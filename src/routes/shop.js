'use strict';
const express = require('express');
const { all, get, run, tx, setting, paymentMethods, audit, SAFEPAY_SANDBOX, STRIPE_TEST_MODE } = require('../db');
const { storeFile, hasFile, findFile, sendFile, proofLimit } = require('../files');
const { SAFEPAY_METHOD, STRIPE_METHOD, checkoutMethods, hostedMethod, fulfillOrder } = require('../order-payment');
const Safepay = require('../safepay');
const Stripe = require('../stripe');
const A = require('../auth');
const U = require('../util');
const N = require('../notify');

const router = express.Router();
const sym = async () => await setting('currency_symbol') || '$';

function cartRows(userId) {
  return all(
    `SELECT s.* FROM cart_items c JOIN scripts s ON s.id = c.script_id
     WHERE c.user_id = ? AND s.active = 1 ORDER BY c.added_at`,
    userId
  );
}
async function cartPayload(userId) {
  await U.expireSales();
  const items = await Promise.all((await cartRows(userId)).map((item) => U.scriptRow(item)));
  const subtotal = items.reduce((a, s) => a + s.price_cents, 0);
  const total = items.reduce((a, s) => a + s.price_now, 0);
  return { items, subtotal, total, savings: subtotal - total, count: items.length };
}

router.get('/cart', A.requireAuth, U.asyncRoute(async (req, res) => res.json(await cartPayload(req.user.id))));

router.post('/cart', A.requireAuth, U.asyncRoute(async (req, res) => {
  const s = req.body.slug
    ? await get('SELECT * FROM scripts WHERE slug = ? AND active = 1', U.clean(req.body.slug, 80))
    : await get('SELECT * FROM scripts WHERE id = ? AND active = 1', Number(req.body.script_id) || 0);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  if (await U.ownsScript(req.user.id, s.id)) {
    return res.status(400).json({ error: 'You already own this script - find it in your Library.' });
  }
  await run('INSERT INTO cart_items(user_id, script_id) VALUES(?,?) ON CONFLICT DO NOTHING', req.user.id, s.id);
  res.json(await cartPayload(req.user.id));
}));

router.delete('/cart/:scriptId', A.requireAuth, U.asyncRoute(async (req, res) => {
  await run('DELETE FROM cart_items WHERE user_id = ? AND script_id = ?', req.user.id, Number(req.params.scriptId) || 0);
  res.json(await cartPayload(req.user.id));
}));

router.delete('/cart', A.requireAuth, U.asyncRoute(async (req, res) => {
  await run('DELETE FROM cart_items WHERE user_id = ?', req.user.id);
  res.json(await cartPayload(req.user.id));
}));

/* ---------- checkout: cart -> order with a payment reference ---------- */
router.post('/checkout', A.requireAuth, U.asyncRoute(async (req, res) => {
  const methodId = U.clean(req.body.method, 40);
  const methods = await checkoutMethods();
  const method = methods.find((m) => m.id === methodId) || methods[0];
  if (!method) return res.status(400).json({ error: 'No payment method is configured yet.' });
  if ([STRIPE_METHOD.id, SAFEPAY_METHOD.id].includes(methodId) && method.id !== methodId) {
    return res.status(400).json({ error: 'This payment method is disabled.' });
  }

  await U.expireSales();
  const items = await cartRows(req.user.id);
  if (!items.length) return res.status(400).json({ error: 'Your cart is empty.' });
  const total = items.reduce((sum, item) => sum + U.effectivePrice(item), 0);
  if (STRIPE_TEST_MODE) {
    if (!Stripe.testConfig()) return res.status(503).json({ error: 'Stripe Test is awaiting merchant configuration.' });
    if (!Number.isSafeInteger(total) || total < Stripe.minimumTotal || total > Stripe.maximumTotal || items.length > 100) {
      return res.status(400).json({ error: 'Stripe requires a total from $0.50 to $999,999.99 and at most 100 items.' });
    }
    const available = await Promise.all(items.map((item) => hasFile('scripts', item.file_name || `${item.slug}.zip`)));
    if (available.includes(false)) {
      return res.status(409).json({ error: 'A file in your cart is unavailable. Remove the item or contact support.' });
    }
  }

  const ref = U.makeRef('BF');
  let tracker;
  if (SAFEPAY_SANDBOX) {
    const config = Safepay.sandboxConfig();
    if (!config) return res.status(503).json({ error: 'Safepay Sandbox is awaiting merchant configuration.' });
    if (total <= 0) return res.status(400).json({ error: 'Safepay checkout requires a positive total.' });
    try {
      tracker = await Safepay.createTracker(config, ref, total);
    } catch {
      return res.status(502).json({ error: 'Safepay could not start this payment. Your cart is ready to retry.' });
    }
  }

  const order = await tx(async () => {
    await U.expireSales();
    const current = await cartRows(req.user.id);
    const prices = new Map(items.map((item) => [item.id, U.effectivePrice(item)]));
    if (current.length !== items.length || current.some((item) => prices.get(item.id) !== U.effectivePrice(item))) {
      return null;
    }
    const saved = await get(
      'INSERT INTO orders(ref, user_id, status, total_cents, method) VALUES(?,?,?,?,?) RETURNING *',
      ref, req.user.id, 'awaiting_payment', total, method.label
    );
    const id = saved.id;
    for (const s of current) {
      await run('INSERT INTO order_items(order_id, script_id, title, price_cents) VALUES(?,?,?,?)',
        id, s.id, s.title, U.effectivePrice(s));
    }
    if (tracker) await run('INSERT INTO safepay_payments(order_id, tracker) VALUES(?,?)', id, tracker);
    await run('DELETE FROM cart_items WHERE user_id = ?', req.user.id);
    return saved;
  });

  if (!order) return res.status(409).json({ error: 'Your cart or prices changed. Refresh the cart and try again.' });
  await audit(req.user, 'order.created', order.ref, { total: order.total_cents });
  res.json({ order: await orderPayload(order), method });
}));

async function orderPayload(o) {
  const items = await all(
    `SELECT oi.title, oi.price_cents, s.slug, s.icon, s.id AS script_id
     FROM order_items oi JOIN scripts s ON s.id = oi.script_id WHERE oi.order_id = ?`,
    o.id
  );
  return {
    ref: o.ref, status: o.status, total_cents: o.total_cents, method: o.method,
    txn_ref: o.txn_ref, note: o.note, admin_note: o.admin_note, hosted_provider: hostedMethod(o)?.id || null,
    created_at: o.created_at, claimed_at: o.claimed_at, verified_at: o.verified_at,
    has_proof: !!o.proof_file, items,
    window_hours: Number(await setting('payment_window_hours')) || 24,
  };
}

router.get('/orders', A.requireAuth, U.asyncRoute(async (req, res) => {
  const rows = await all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC', req.user.id);
  const orders = await Promise.all(rows.map(orderPayload));
  res.json({ orders });
}));

router.get('/orders/:ref', A.requireAuth, U.asyncRoute(async (req, res) => {
  const o = await get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  const provider = hostedMethod(o);
  if (provider) {
    const order = await orderPayload(o);
    if (provider === STRIPE_METHOD && o.status === 'awaiting_payment') {
      order.payment_attempt = (await Stripe.latestAttempt(o.id))?.state || null;
    }
    return res.json({ order, method: provider });
  }
  const methods = await paymentMethods();
  const method = methods.find((m) => m.label === o.method) || methods[0] || null;
  res.json({ order: await orderPayload(o), method, methods });
}));

router.post('/orders/:ref/stripe-checkout', A.requireAuth, U.asyncRoute(async (req, res) => {
  if (!STRIPE_TEST_MODE) return res.sendStatus(404);
  const order = await get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!order || hostedMethod(order) !== STRIPE_METHOD) return res.sendStatus(404);
  res.set('Cache-Control', 'no-store');
  if (order.status !== 'awaiting_payment') return res.json({ order: await orderPayload(order) });
  const config = Stripe.testConfig();
  if (!config) return res.status(503).json({ error: 'Stripe Test is awaiting merchant configuration.' });
  try {
    const checkout = req.body?.confirmOnly === true
      ? await Stripe.confirmCheckout(config, order)
      : await Stripe.openCheckout(config, order);
    const current = await get('SELECT * FROM orders WHERE id = ?', order.id);
    res.json(current.status === 'awaiting_payment' ? checkout : { order: await orderPayload(current) });
  } catch (error) {
    const diagnostic = {
      type: error.type || error.name,
      code: error.code,
      parameter: error.param,
      status: error.statusCode,
      requestId: error.requestId,
    };
    console.error('[stripe checkout]', diagnostic);
    await audit(null, 'order.stripe_checkout_failed', order.ref, diagnostic).catch(() => {
      console.error('[stripe checkout] Could not save the failure to the order audit log.');
    });
    if (['StripeAuthenticationError', 'StripePermissionError'].includes(error.type)) {
      return res.status(503).json({ error: 'The Stripe Test key is invalid or lacks checkout permissions.' });
    }
    if (error.type === 'StripeIdempotencyError' || error.type === 'StripeRateLimitError') {
      return res.status(503).set('Retry-After', '2').json({ error: 'Stripe is still opening checkout. Try again in a moment.' });
    }
    if (error.code === 'amount_too_small') {
      return res.status(422).json({ error: 'This order is below the minimum payment amount for Stripe. Start a new order with a higher total.' });
    }
    res.status(502).json({ error: 'Stripe could not open checkout. Your order is saved. Try again shortly.' });
  }
}));

router.post('/payments/stripe/webhook', U.asyncRoute(async (req, res) => {
  if (!STRIPE_TEST_MODE) return res.sendStatus(404);
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(503);
  const event = Stripe.parseEvent(req.body, req.get('stripe-signature'), secret);
  if (!event) return res.sendStatus(400);
  await Stripe.applyEvent(event);
  res.sendStatus(204);
}));

router.post('/orders/:ref/safepay-checkout', A.requireAuth, U.asyncRoute(async (req, res) => {
  if (!SAFEPAY_SANDBOX) return res.status(404).json({ error: 'Not found.' });
  const order = await get(
    'SELECT o.*, p.tracker FROM orders o JOIN safepay_payments p ON p.order_id = o.id WHERE o.ref = ? AND o.user_id = ?',
    req.params.ref, req.user.id
  );
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.status !== 'awaiting_payment') return res.json({ order: await orderPayload(order) });
  const config = Safepay.sandboxConfig();
  if (!config) return res.status(503).json({ error: 'Safepay Sandbox is awaiting merchant configuration.' });
  let url;
  try {
    url = await Safepay.checkoutUrl(config, order.ref, order.tracker);
  } catch {
    return res.status(502).json({ error: 'Safepay could not open checkout. Please try again.' });
  }
  const current = await get('SELECT * FROM orders WHERE id = ?', order.id);
  res.set('Cache-Control', 'no-store');
  res.json(current.status === 'awaiting_payment' ? { url } : { order: await orderPayload(current) });
}));

router.post('/payments/safepay/webhook', U.asyncRoute(async (req, res) => {
  if (!SAFEPAY_SANDBOX) return res.sendStatus(404);
  const secret = process.env.SAFEPAY_WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(503);
  if (!Safepay.validWebhook(req.body, req.get('x-sfpy-signature'), secret)) return res.sendStatus(403);

  const { tracker, state, metadata } = req.body.data;
  if (state !== 'TRACKER_ENDED' || typeof tracker !== 'string') return res.sendStatus(204);
  // The authenticated session creation bound this tracker to Blackforge's PKR total.
  const order = await get(
    'SELECT o.* FROM orders o JOIN safepay_payments p ON p.order_id = o.id WHERE p.tracker = ?',
    tracker
  );
  if (!order || order.status !== 'awaiting_payment') return res.sendStatus(204);
  if (metadata?.order_id != null && String(metadata.order_id) !== order.ref) return res.sendStatus(400);

  const items = await fulfillOrder(order, { transactionRef: tracker });
  if (items) await audit(null, 'order.safepay_paid', order.ref, { items: items.length });
  res.sendStatus(204);
}));

/* ---------- "I have paid" -> queue for admin verification + fan out alerts ---------- */
router.post('/orders/:ref/claim', A.requireAuth, U.asyncRoute(async (req, res) => {
  const o = await get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (hostedMethod(o)) return res.status(400).json({ error: 'The payment provider confirms this payment automatically.' });
  if (o.status === 'paid') return res.status(400).json({ error: 'This order is already unlocked.' });
  if (o.status === 'awaiting_verification') return res.json({ order: await orderPayload(o) });

  const txn = U.clean(req.body.txn_ref, 80);
  const note = U.clean(req.body.note, 500);
  let proofFile = '';

  if (req.body.proof) {
    const m = /^data:(image\/(png|jpe?g|webp|gif)|application\/pdf);base64,/.exec(String(req.body.proof));
    if (!m) return res.status(400).json({ error: 'Proof must be a PNG, JPG, WEBP, GIF or PDF.' });
    const b64 = String(req.body.proof).slice(m[0].length);
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > proofLimit * 1024 * 1024) return res.status(413).json({ error: `Proof file must be under ${proofLimit} MB.` });
    const ext = m[1] === 'application/pdf' ? 'pdf' : m[1].split('/')[1].replace('jpeg', 'jpg');
    proofFile = await storeFile('proofs', `${o.ref}.${ext}`, buf, m[1]);
  }

  const update = await run(
    `UPDATE orders SET status = 'awaiting_verification', txn_ref = ?, note = ?, proof_file = ?, claimed_at = datetime('now')
     WHERE id = ? AND status = ?`,
    txn, note, proofFile, o.id, o.status
  );
  if (!update.changes) return res.status(409).json({ error: 'The order status changed. Reload the order to continue.' });
  const fresh = await get('SELECT * FROM orders WHERE id = ?', o.id);
  const items = (await all('SELECT title FROM order_items WHERE order_id = ?', o.id)).map((i) => '  - ' + i.title);
  const hours = Number(await setting('payment_window_hours')) || 24;

  await N.notifyUser(req.user.id, 'order',
    'Payment reported - ' + fresh.ref,
    `We have your payment report. An admin will unlock your files within ${hours} hours.`,
    '/account.html#orders');

  const body = [
    `NEW PAYMENT TO VERIFY  -  ${fresh.ref}`,
    '',
    `Customer : ${req.user.username} <${req.user.email}>`,
    `Amount   : ${await sym()}${(fresh.total_cents / 100).toFixed(2)}`,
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
  await audit(req.user, 'order.claimed', fresh.ref, { txn, fanout });

  res.json({
    order: await orderPayload(fresh),
    message: `Payment received. Your scripts will be unlocked within ${hours} hours.`,
    notified: fanout,
  });
}));

router.post('/orders/:ref/cancel', A.requireAuth, U.asyncRoute(async (req, res) => {
  const o = await get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (hostedMethod(o)) return res.status(400).json({ error: 'Leave the hosted checkout to stop payment.' });
  if (o.status !== 'awaiting_payment') {
    return res.status(400).json({ error: 'Only unpaid orders can be cancelled.' });
  }
  const update = await run("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'awaiting_payment'", o.id);
  if (!update.changes) return res.status(409).json({ error: 'The order status changed. Reload the order to continue.' });
  res.json({ ok: true });
}));

/* ---------- library + gated downloads ---------- */
router.get('/library', A.requireAuth, U.asyncRoute(async (req, res) => {
  const rows = (await Promise.all((await all(
    `SELECT s.*, e.locked, e.granted_at, e.source FROM entitlements e
     JOIN scripts s ON s.id = e.script_id WHERE e.user_id = ? ORDER BY e.granted_at DESC`,
    req.user.id
  )).map(async (s) => ({
    ...await U.scriptRow(s),
    locked: !!s.locked,
    granted_at: s.granted_at,
    source: s.source,
    reviewed: !!await get('SELECT 1 FROM reviews WHERE user_id = ? AND script_id = ?', req.user.id, s.id),
  }))));
  res.json({ items: rows });
}));

router.get('/download/:slug', A.requireAuth, U.asyncRoute(async (req, res) => {
  const s = await get('SELECT * FROM scripts WHERE slug = ?', req.params.slug);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  const ent = await get('SELECT * FROM entitlements WHERE user_id = ? AND script_id = ?', req.user.id, s.id);
  if (!ent) return res.status(403).json({ error: 'You do not own this script.' });
  if (ent.locked) return res.status(403).json({ error: 'An admin has locked this script for your account.' });

  const key = s.file_name || `${s.slug}.zip`;
  const file = await findFile('scripts', key);
  if (!file) return res.status(404).json({ error: 'The file is not on the server yet. Contact support.' });

  await run('UPDATE scripts SET downloads = downloads + 1 WHERE id = ?', s.id);
  await audit(req.user, 'download', s.slug, {});
  await sendFile(res, file, key);
}));

module.exports = router;
