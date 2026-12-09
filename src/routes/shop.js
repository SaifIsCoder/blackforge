'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const { all, get, run, tx, setting, paymentMethods, audit } = require('../db');
const A = require('../auth');
const U = require('../util');
const N = require('../notify');

const router = express.Router();
const PROOF_DIR = path.join(__dirname, '..', '..', 'storage', 'proofs');
const SCRIPT_DIR = path.join(__dirname, '..', '..', 'storage', 'scripts');
fs.mkdirSync(PROOF_DIR, { recursive: true });
fs.mkdirSync(SCRIPT_DIR, { recursive: true });

const sym = () => setting('currency_symbol') || '$';

function cartRows(userId) {
  return all(
    `SELECT s.* FROM cart_items c JOIN scripts s ON s.id = c.script_id
     WHERE c.user_id = ? AND s.active = 1 ORDER BY c.added_at`,
    userId
  ).map((s) => U.scriptRow(s));
}
function cartPayload(userId) {
  U.expireSales();
  const items = cartRows(userId);
  const subtotal = items.reduce((a, s) => a + s.price_cents, 0);
  const total = items.reduce((a, s) => a + s.price_now, 0);
  return { items, subtotal, total, savings: subtotal - total, count: items.length };
}

router.get('/cart', A.requireAuth, (req, res) => res.json(cartPayload(req.user.id)));

router.post('/cart', A.requireAuth, (req, res) => {
  const s = req.body.slug
    ? get('SELECT * FROM scripts WHERE slug = ? AND active = 1', U.clean(req.body.slug, 80))
    : get('SELECT * FROM scripts WHERE id = ? AND active = 1', Number(req.body.script_id) || 0);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  if (U.ownsScript(req.user.id, s.id)) {
    return res.status(400).json({ error: 'You already own this script - find it in your Library.' });
  }
  run('INSERT OR IGNORE INTO cart_items(user_id, script_id) VALUES(?,?)', req.user.id, s.id);
  res.json(cartPayload(req.user.id));
});

router.delete('/cart/:scriptId', A.requireAuth, (req, res) => {
  run('DELETE FROM cart_items WHERE user_id = ? AND script_id = ?', req.user.id, Number(req.params.scriptId) || 0);
  res.json(cartPayload(req.user.id));
});

router.delete('/cart', A.requireAuth, (req, res) => {
  run('DELETE FROM cart_items WHERE user_id = ?', req.user.id);
  res.json(cartPayload(req.user.id));
});

/* ---------- checkout: cart -> order with a payment reference ---------- */
router.post('/checkout', A.requireAuth, U.asyncRoute(async (req, res) => {
  const methodId = U.clean(req.body.method, 40);
  const methods = paymentMethods();
  const method = methods.find((m) => m.id === methodId) || methods[0];
  if (!method) return res.status(400).json({ error: 'No payment method is configured yet.' });

  const cart = cartPayload(req.user.id);
  if (!cart.count) return res.status(400).json({ error: 'Your cart is empty.' });

  const order = tx(() => {
    const ref = U.makeRef('BF');
    const r = run(
      'INSERT INTO orders(ref, user_id, status, total_cents, method) VALUES(?,?,?,?,?)',
      ref, req.user.id, 'awaiting_payment', cart.total, method.label
    );
    const id = Number(r.lastInsertRowid);
    for (const s of cart.items) {
      run('INSERT INTO order_items(order_id, script_id, title, price_cents) VALUES(?,?,?,?)',
        id, s.id, s.title, s.price_now);
    }
    run('DELETE FROM cart_items WHERE user_id = ?', req.user.id);
    return get('SELECT * FROM orders WHERE id = ?', id);
  });

  audit(req.user, 'order.created', order.ref, { total: order.total_cents });
  res.json({ order: orderPayload(order, req.user.id), method });
}));

function orderPayload(o, userId) {
  const items = all(
    `SELECT oi.title, oi.price_cents, s.slug, s.icon, s.id AS script_id
     FROM order_items oi JOIN scripts s ON s.id = oi.script_id WHERE oi.order_id = ?`,
    o.id
  );
  return {
    ref: o.ref, status: o.status, total_cents: o.total_cents, method: o.method,
    txn_ref: o.txn_ref, note: o.note, admin_note: o.admin_note,
    created_at: o.created_at, claimed_at: o.claimed_at, verified_at: o.verified_at,
    has_proof: !!o.proof_file, items,
    window_hours: Number(setting('payment_window_hours')) || 24,
  };
}

router.get('/orders', A.requireAuth, (req, res) => {
  const orders = all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC', req.user.id)
    .map((o) => orderPayload(o, req.user.id));
  res.json({ orders });
});

router.get('/orders/:ref', A.requireAuth, (req, res) => {
  const o = get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  const methods = paymentMethods();
  const method = methods.find((m) => m.label === o.method) || methods[0] || null;
  res.json({ order: orderPayload(o, req.user.id), method, methods });
});

/* ---------- "I have paid" -> queue for admin verification + fan out alerts ---------- */
router.post('/orders/:ref/claim', A.requireAuth, U.asyncRoute(async (req, res) => {
  const o = get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (o.status === 'paid') return res.status(400).json({ error: 'This order is already unlocked.' });
  if (o.status === 'awaiting_verification') return res.json({ order: orderPayload(o, req.user.id) });

  const txn = U.clean(req.body.txn_ref, 80);
  const note = U.clean(req.body.note, 500);
  let proofFile = '';

  if (req.body.proof) {
    const m = /^data:(image\/(png|jpe?g|webp|gif)|application\/pdf);base64,/.exec(String(req.body.proof));
    if (!m) return res.status(400).json({ error: 'Proof must be a PNG, JPG, WEBP, GIF or PDF.' });
    const b64 = String(req.body.proof).slice(m[0].length);
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > 4 * 1024 * 1024) return res.status(413).json({ error: 'Proof file must be under 4 MB.' });
    const ext = m[1] === 'application/pdf' ? 'pdf' : m[1].split('/')[1].replace('jpeg', 'jpg');
    proofFile = `${o.ref}-${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(PROOF_DIR, proofFile), buf);
  }

  run(
    "UPDATE orders SET status = 'awaiting_verification', txn_ref = ?, note = ?, proof_file = ?, claimed_at = datetime('now') WHERE id = ?",
    txn, note, proofFile, o.id
  );
  const fresh = get('SELECT * FROM orders WHERE id = ?', o.id);
  const items = all('SELECT title FROM order_items WHERE order_id = ?', o.id).map((i) => '  - ' + i.title);
  const hours = Number(setting('payment_window_hours')) || 24;

  N.notifyUser(req.user.id, 'order',
    'Payment reported - ' + fresh.ref,
    `We have your payment report. An admin will unlock your files within ${hours} hours.`,
    '/account.html#orders');

  const body = [
    `NEW PAYMENT TO VERIFY  -  ${fresh.ref}`,
    '',
    `Customer : ${req.user.username} <${req.user.email}>`,
    `Amount   : ${sym()}${(fresh.total_cents / 100).toFixed(2)}`,
    `Method   : ${fresh.method}`,
    `Txn ref  : ${txn || '(not supplied)'}`,
    `Proof    : ${proofFile ? 'attached in dashboard' : 'none'}`,
    `Note     : ${note || '-'}`,
    '',
    'Scripts to unlock:',
    ...items,
    '',
    `Unlock within ${hours}h from the admin dashboard -> Orders.`,
  ].join('\n');

  const fanout = await N.alertAdmins(`[BlockForge] Verify payment ${fresh.ref}`, body, '/account.html');
  audit(req.user, 'order.claimed', fresh.ref, { txn, fanout });

  res.json({
    order: orderPayload(fresh, req.user.id),
    message: `Payment received. Your scripts will be unlocked within ${hours} hours.`,
    notified: fanout,
  });
}));

router.post('/orders/:ref/cancel', A.requireAuth, (req, res) => {
  const o = get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (o.status !== 'awaiting_payment') {
    return res.status(400).json({ error: 'Only unpaid orders can be cancelled.' });
  }
  run("UPDATE orders SET status = 'cancelled' WHERE id = ?", o.id);
  res.json({ ok: true });
});

/* ---------- library + gated downloads ---------- */
router.get('/library', A.requireAuth, (req, res) => {
  const rows = all(
    `SELECT s.*, e.locked, e.granted_at, e.source FROM entitlements e
     JOIN scripts s ON s.id = e.script_id WHERE e.user_id = ? ORDER BY e.granted_at DESC`,
    req.user.id
  ).map((s) => ({
    ...U.scriptRow(s),
    locked: !!s.locked,
    granted_at: s.granted_at,
    source: s.source,
    reviewed: !!get('SELECT 1 FROM reviews WHERE user_id = ? AND script_id = ?', req.user.id, s.id),
  }));
  res.json({ items: rows });
});

router.get('/download/:slug', A.requireAuth, (req, res) => {
  const s = get('SELECT * FROM scripts WHERE slug = ?', req.params.slug);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  const ent = get('SELECT * FROM entitlements WHERE user_id = ? AND script_id = ?', req.user.id, s.id);
  if (!ent) return res.status(403).json({ error: 'You do not own this script.' });
  if (ent.locked) return res.status(403).json({ error: 'An admin has locked this script for your account.' });

  const file = path.join(SCRIPT_DIR, s.file_name || `${s.slug}.zip`);
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'The file is not on the server yet. Contact support.' });

  run('UPDATE scripts SET downloads = downloads + 1 WHERE id = ?', s.id);
  audit(req.user, 'download', s.slug, {});
  res.download(file, path.basename(file));
});

module.exports = router;
