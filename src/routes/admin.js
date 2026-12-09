'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const { all, get, run, tx, setting, setSetting, allSettings, paymentMethods, audit } = require('../db');
const A = require('../auth');
const U = require('../util');
const N = require('../notify');

const router = express.Router();
const PROOF_DIR = path.join(__dirname, '..', '..', 'storage', 'proofs');
const SCRIPT_DIR = path.join(__dirname, '..', '..', 'storage', 'scripts');
const sym = () => setting('currency_symbol') || '$';

/* ---------------- hidden admin authentication ---------------- */
router.post('/login', (req, res) => {
  const ident = U.clean(req.body.identifier, 120).toLowerCase();
  const password = String(req.body.password || '');
  if (!A.throttle('adm:' + (req.ip || 'x'), 6, 600000)) {
    return res.status(429).json({ error: 'Locked out. Try again in 10 minutes.' });
  }
  const user = get(
    "SELECT * FROM users WHERE role = 'admin' AND (email = ? OR lower(username) = ?)", ident, ident
  );
  if (!user || user.banned || !A.verifyPassword(password, user.pass_hash)) {
    return res.status(401).json({ error: 'Access denied.' });
  }
  A.createSession(res, user, 'admin');
  audit(user, 'admin.login', user.username, { ip: req.ip });
  res.json({ admin: A.publicUser(user) });
});

router.post('/logout', (req, res) => {
  A.destroySession(req, res, 'admin');
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.admin) return res.status(401).json({ admin: null });
  res.json({ admin: A.publicUser(req.admin) });
});

/* everything below requires an admin session */
router.use(A.requireAdmin);

/* ---------------- overview ---------------- */
router.get('/overview', (req, res) => {
  U.expireSales();
  res.json({
    pending_orders: get("SELECT COUNT(*) n FROM orders WHERE status = 'awaiting_verification'").n,
    awaiting_payment: get("SELECT COUNT(*) n FROM orders WHERE status = 'awaiting_payment'").n,
    new_requests: get("SELECT COUNT(*) n FROM custom_requests WHERE status = 'new'").n,
    scripts: get('SELECT COUNT(*) n FROM scripts').n,
    on_sale: get('SELECT COUNT(*) n FROM scripts WHERE on_sale = 1').n,
    customers: get("SELECT COUNT(*) n FROM users WHERE role = 'customer'").n,
    admins: get("SELECT COUNT(*) n FROM users WHERE role = 'admin'").n,
    posts: get('SELECT COUNT(*) n FROM posts WHERE hidden = 0').n,
    revenue_cents: get("SELECT COALESCE(SUM(total_cents), 0) n FROM orders WHERE status = 'paid'").n,
    revenue_30d: get("SELECT COALESCE(SUM(total_cents), 0) n FROM orders WHERE status = 'paid' AND verified_at > datetime('now', '-30 days')").n,
    top: all(
      `SELECT s.title, s.slug, COUNT(oi.id) sales FROM order_items oi
       JOIN orders o ON o.id = oi.order_id AND o.status = 'paid'
       JOIN scripts s ON s.id = oi.script_id GROUP BY s.id ORDER BY sales DESC LIMIT 5`
    ),
    recent_audit: all('SELECT actor_name, action, target, created_at FROM audit_log ORDER BY id DESC LIMIT 12'),
  });
});

/* ---------------- scripts ---------------- */
router.get('/scripts', (req, res) => {
  res.json({ scripts: all('SELECT * FROM scripts ORDER BY id DESC').map((s) => U.scriptRow(s)) });
});

function writeFeatures(scriptId, features) {
  run('DELETE FROM features WHERE script_id = ?', scriptId);
  (features || []).slice(0, 12).forEach((f, i) => {
    const title = U.clean(f.title, 80);
    if (!title) return;
    run('INSERT INTO features(script_id, icon, title, body, sort) VALUES(?,?,?,?,?)',
      scriptId, U.clean(f.icon, 30) || 'emerald', title, U.clean(f.body, 300), i);
  });
}

function scriptFields(b) {
  return {
    title: U.clean(b.title, 100),
    tagline: U.clean(b.tagline, 160),
    description: U.clean(b.description, 8000),
    install_notes: U.clean(b.install_notes, 4000),
    price_cents: Math.max(0, Math.round(Number(b.price) * 100) || 0),
    category: U.clean(b.category, 40) || 'utility',
    platform: U.clean(b.platform, 60) || 'Paper / Spigot',
    version: U.clean(b.version, 20) || '1.0.0',
    mc_versions: U.clean(b.mc_versions, 40) || '1.20 - 1.21',
    icon: U.clean(b.icon, 30) || 'diamond',
    rarity: ['common', 'rare', 'epic', 'legendary'].includes(b.rarity) ? b.rarity : 'common',
    featured: b.featured ? 1 : 0,
    active: b.active === false ? 0 : 1,
  };
}

router.post('/scripts', (req, res) => {
  const f = scriptFields(req.body);
  if (!f.title) return res.status(400).json({ error: 'Title is required.' });
  let slug = U.clean(req.body.slug, 80) || U.slugify(f.title);
  let n = 1;
  while (get('SELECT 1 FROM scripts WHERE slug = ?', slug)) slug = `${U.slugify(f.title)}-${++n}`;

  const id = tx(() => {
    const r = run(
      `INSERT INTO scripts(slug, title, tagline, description, install_notes, price_cents, category,
        platform, version, mc_versions, icon, rarity, featured, active, file_name)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      slug, f.title, f.tagline, f.description, f.install_notes, f.price_cents, f.category,
      f.platform, f.version, f.mc_versions, f.icon, f.rarity, f.featured, f.active, `${slug}.zip`
    );
    const sid = Number(r.lastInsertRowid);
    writeFeatures(sid, req.body.features);
    return sid;
  });
  audit(req.admin, 'script.create', slug, {});
  res.json({ script: U.scriptRow(get('SELECT * FROM scripts WHERE id = ?', id)) });
});

router.patch('/scripts/:id', (req, res) => {
  const s = get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  const f = scriptFields({ ...s, ...req.body, price: req.body.price != null ? req.body.price : s.price_cents / 100 });
  run(
    `UPDATE scripts SET title=?, tagline=?, description=?, install_notes=?, price_cents=?, category=?,
      platform=?, version=?, mc_versions=?, icon=?, rarity=?, featured=?, active=?, updated_at=datetime('now')
     WHERE id = ?`,
    f.title, f.tagline, f.description, f.install_notes, f.price_cents, f.category, f.platform,
    f.version, f.mc_versions, f.icon, f.rarity, f.featured, f.active, s.id
  );
  if (Array.isArray(req.body.features)) writeFeatures(s.id, req.body.features);
  audit(req.admin, 'script.update', s.slug, {});
  res.json({ script: U.scriptRow(get('SELECT * FROM scripts WHERE id = ?', s.id)) });
});

router.delete('/scripts/:id', (req, res) => {
  const s = get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  const sold = get('SELECT COUNT(*) n FROM entitlements WHERE script_id = ?', s.id).n;
  if (sold > 0 && req.query.force !== '1') {
    run('UPDATE scripts SET active = 0, featured = 0, on_sale = 0 WHERE id = ?', s.id);
    audit(req.admin, 'script.retire', s.slug, { owners: sold });
    return res.json({ ok: true, retired: true, message: `${sold} customer(s) own this script, so it was retired from the shop instead of deleted.` });
  }
  run('DELETE FROM scripts WHERE id = ?', s.id);
  audit(req.admin, 'script.delete', s.slug, {});
  res.json({ ok: true, deleted: true });
});

/* sale on / off - the shop and Sales page follow this flag automatically */
router.post('/scripts/:id/sale', (req, res) => {
  const s = get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  const cents = Math.round(Number(req.body.sale_price) * 100);
  if (!Number.isFinite(cents) || cents < 0) return res.status(400).json({ error: 'Enter a valid sale price.' });
  if (cents >= s.price_cents) return res.status(400).json({ error: 'The sale price must be lower than the normal price.' });
  const ends = U.clean(req.body.sale_ends, 30) || null;
  run("UPDATE scripts SET on_sale = 1, sale_cents = ?, sale_ends = ?, updated_at = datetime('now') WHERE id = ?",
    cents, ends, s.id);
  audit(req.admin, 'script.sale.on', s.slug, { cents, ends });
  res.json({ script: U.scriptRow(get('SELECT * FROM scripts WHERE id = ?', s.id)) });
});

router.delete('/scripts/:id/sale', (req, res) => {
  const s = get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  run("UPDATE scripts SET on_sale = 0, sale_cents = NULL, sale_ends = NULL, updated_at = datetime('now') WHERE id = ?", s.id);
  audit(req.admin, 'script.sale.off', s.slug, {});
  res.json({ script: U.scriptRow(get('SELECT * FROM scripts WHERE id = ?', s.id)) });
});

router.post('/scripts/:id/file', (req, res) => {
  const s = get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  const raw = String(req.body.file || '');
  const m = /^data:([\w.+-]+\/[\w.+-]+)?;base64,/.exec(raw);
  if (!m) return res.status(400).json({ error: 'Upload a file.' });
  const buf = Buffer.from(raw.slice(m[0].length), 'base64');
  if (buf.length > 25 * 1024 * 1024) return res.status(413).json({ error: 'Files must be under 25 MB.' });
  const name = U.clean(req.body.filename, 80).replace(/[^A-Za-z0-9._-]/g, '_') || `${s.slug}.zip`;
  fs.mkdirSync(SCRIPT_DIR, { recursive: true });
  fs.writeFileSync(path.join(SCRIPT_DIR, name), buf);
  run('UPDATE scripts SET file_name = ? WHERE id = ?', name, s.id);
  audit(req.admin, 'script.file', s.slug, { name, bytes: buf.length });
  res.json({ ok: true, file_name: name, bytes: buf.length });
});

/* ---------------- orders ---------------- */
router.get('/orders', (req, res) => {
  const status = U.clean(req.query.status, 30);
  let sql = `SELECT o.*, u.username, u.email FROM orders o JOIN users u ON u.id = o.user_id`;
  const params = [];
  if (status && status !== 'all') { sql += ' WHERE o.status = ?'; params.push(status); }
  sql += ` ORDER BY CASE o.status WHEN 'awaiting_verification' THEN 0 WHEN 'awaiting_payment' THEN 1 ELSE 2 END, o.id DESC LIMIT 200`;
  res.json({
    orders: all(sql, ...params).map((o) => ({
      ref: o.ref, status: o.status, total_cents: o.total_cents, method: o.method,
      txn_ref: o.txn_ref, note: o.note, admin_note: o.admin_note, proof_file: o.proof_file,
      created_at: o.created_at, claimed_at: o.claimed_at, verified_at: o.verified_at,
      user: { id: o.user_id, username: o.username, email: o.email },
      items: all(`SELECT oi.title, oi.price_cents, s.slug FROM order_items oi
                  JOIN scripts s ON s.id = oi.script_id WHERE oi.order_id = ?`, o.id),
    })),
  });
});

router.get('/orders/:ref/proof', (req, res) => {
  const o = get('SELECT * FROM orders WHERE ref = ?', req.params.ref);
  if (!o || !o.proof_file) return res.status(404).send('No proof uploaded.');
  const p = path.join(PROOF_DIR, o.proof_file);
  if (!fs.existsSync(p)) return res.status(404).send('File missing.');
  res.sendFile(p);
});

router.post('/orders/:ref/verify', U.asyncRoute(async (req, res) => {
  const o = get('SELECT * FROM orders WHERE ref = ?', req.params.ref);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (o.status === 'paid') return res.status(400).json({ error: 'Already verified.' });

  const items = all('SELECT * FROM order_items WHERE order_id = ?', o.id);
  tx(() => {
    for (const it of items) {
      run(
        `INSERT INTO entitlements(user_id, script_id, order_id, source, granted_by, locked)
         VALUES(?,?,?,'purchase',?,0)
         ON CONFLICT(user_id, script_id) DO UPDATE SET locked = 0, order_id = excluded.order_id`,
        o.user_id, it.script_id, o.id, req.admin.id
      );
    }
    run("UPDATE orders SET status = 'paid', verified_at = datetime('now'), verified_by = ?, admin_note = ? WHERE id = ?",
      req.admin.id, U.clean(req.body.admin_note, 400), o.id);
  });

  const buyer = get('SELECT * FROM users WHERE id = ?', o.user_id);
  N.notifyUser(buyer.id, 'unlock', 'Your scripts are unlocked',
    `Order ${o.ref} is verified. ${items.length} file(s) are ready in your Library.`, '/account.html#library');
  await N.sendEmail(
    buyer.email,
    `[BlockForge] Order ${o.ref} unlocked`,
    [`Hi ${buyer.username},`, '', `Your payment for order ${o.ref} has been verified.`,
      '', 'Unlocked:', ...items.map((i) => '  - ' + i.title), '',
      'Download any time from your Library: /account.html#library', '', '- The BlockForge team'].join('\n')
  );
  audit(req.admin, 'order.verify', o.ref, { user: buyer.username, items: items.length });
  res.json({ ok: true });
}));

router.post('/orders/:ref/reject', U.asyncRoute(async (req, res) => {
  const o = get('SELECT * FROM orders WHERE ref = ?', req.params.ref);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  const reason = U.clean(req.body.reason, 400) || 'We could not match your payment.';
  run("UPDATE orders SET status = 'rejected', admin_note = ? WHERE id = ?", reason, o.id);
  const buyer = get('SELECT * FROM users WHERE id = ?', o.user_id);
  N.notifyUser(buyer.id, 'warn', `Order ${o.ref} needs attention`, reason, '/account.html#orders');
  await N.sendEmail(buyer.email, `[BlockForge] Order ${o.ref} could not be verified`,
    `Hi ${buyer.username},\n\n${reason}\n\nReply to this email or post in #script-help and we will sort it out.\n`);
  audit(req.admin, 'order.reject', o.ref, { reason });
  res.json({ ok: true });
}));

/* ---------------- users, roles, per-user script locks ---------------- */
router.get('/users', (req, res) => {
  const q = U.clean(req.query.q, 60).toLowerCase();
  const rows = all(
    `SELECT * FROM users ${q ? 'WHERE lower(username) LIKE ? OR lower(email) LIKE ?' : ''} ORDER BY role DESC, id DESC LIMIT 300`,
    ...(q ? [`%${q}%`, `%${q}%`] : [])
  );
  res.json({
    users: rows.map((u) => ({
      id: u.id, username: u.username, email: u.email, role: u.role,
      is_primary: !!u.is_primary, banned: !!u.banned, skin: u.skin,
      whatsapp: u.whatsapp, created_at: u.created_at,
      owned: get('SELECT COUNT(*) n FROM entitlements WHERE user_id = ?', u.id).n,
      spent: get("SELECT COALESCE(SUM(total_cents), 0) n FROM orders WHERE user_id = ? AND status = 'paid'", u.id).n,
    })),
  });
});

router.get('/users/:id/entitlements', (req, res) => {
  const uid = Number(req.params.id) || 0;
  res.json({
    entitlements: all(
      `SELECT s.id script_id, s.title, s.slug, s.icon, e.locked, e.source, e.granted_at
       FROM entitlements e JOIN scripts s ON s.id = e.script_id WHERE e.user_id = ? ORDER BY e.granted_at DESC`,
      uid
    ).map((e) => ({ ...e, locked: !!e.locked })),
    catalogue: all('SELECT id, title, slug, icon FROM scripts ORDER BY title'),
  });
});

router.post('/users/:id/grant', (req, res) => {
  const uid = Number(req.params.id) || 0;
  const sid = Number(req.body.script_id) || 0;
  const u = get('SELECT * FROM users WHERE id = ?', uid);
  const s = get('SELECT * FROM scripts WHERE id = ?', sid);
  if (!u || !s) return res.status(404).json({ error: 'User or script not found.' });
  run(
    `INSERT INTO entitlements(user_id, script_id, source, granted_by, locked) VALUES(?,?,'grant',?,0)
     ON CONFLICT(user_id, script_id) DO UPDATE SET locked = 0`,
    uid, sid, req.admin.id
  );
  N.notifyUser(uid, 'unlock', 'A script was added to your Library', `${s.title} is now available to download.`, '/account.html#library');
  audit(req.admin, 'entitlement.grant', `${u.username}/${s.slug}`, {});
  res.json({ ok: true });
});

/* lock / unlock one script for one specific user */
router.post('/users/:id/lock', (req, res) => {
  const uid = Number(req.params.id) || 0;
  const sid = Number(req.body.script_id) || 0;
  const locked = req.body.locked ? 1 : 0;
  const u = get('SELECT * FROM users WHERE id = ?', uid);
  const s = get('SELECT * FROM scripts WHERE id = ?', sid);
  if (!u || !s) return res.status(404).json({ error: 'User or script not found.' });
  if (!get('SELECT 1 FROM entitlements WHERE user_id = ? AND script_id = ?', uid, sid)) {
    return res.status(404).json({ error: 'That user does not have this script.' });
  }
  run('UPDATE entitlements SET locked = ? WHERE user_id = ? AND script_id = ?', locked, uid, sid);
  N.notifyUser(uid, locked ? 'warn' : 'unlock',
    locked ? `${s.title} was locked` : `${s.title} was unlocked`,
    locked ? 'Contact support if you think this is a mistake.' : 'You can download it again from your Library.',
    '/account.html#library');
  audit(req.admin, locked ? 'entitlement.lock' : 'entitlement.unlock', `${u.username}/${s.slug}`, {});
  res.json({ ok: true, locked: !!locked });
});

router.delete('/users/:id/entitlements/:scriptId', (req, res) => {
  run('DELETE FROM entitlements WHERE user_id = ? AND script_id = ?',
    Number(req.params.id) || 0, Number(req.params.scriptId) || 0);
  audit(req.admin, 'entitlement.revoke', `${req.params.id}/${req.params.scriptId}`, {});
  res.json({ ok: true });
});

router.post('/users/:id/ban', (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', Number(req.params.id) || 0);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  if (u.is_primary) return res.status(403).json({ error: 'The primary admin cannot be suspended.' });
  if (u.role === 'admin' && !req.admin.is_primary) {
    return res.status(403).json({ error: 'Only the primary admin can suspend another admin.' });
  }
  const banned = req.body.banned ? 1 : 0;
  run('UPDATE users SET banned = ? WHERE id = ?', banned, u.id);
  if (banned) run('DELETE FROM sessions WHERE user_id = ?', u.id);
  audit(req.admin, banned ? 'user.ban' : 'user.unban', u.username, {});
  res.json({ ok: true, banned: !!banned });
});

/* only the primary admin hands out or removes admin status */
router.post('/users/:id/role', A.requirePrimary, (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', Number(req.params.id) || 0);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  if (u.is_primary) return res.status(403).json({ error: 'The primary admin role cannot be changed.' });
  const role = req.body.role === 'admin' ? 'admin' : 'customer';
  run('UPDATE users SET role = ? WHERE id = ?', role, u.id);
  // switching role invalidates every existing session for that account
  run('DELETE FROM sessions WHERE user_id = ?', u.id);
  if (role === 'admin' && req.body.whatsapp) {
    run('UPDATE users SET whatsapp = ? WHERE id = ?', U.clean(req.body.whatsapp, 24), u.id);
  }
  N.notifyUser(u.id, 'info',
    role === 'admin' ? 'You are now a BlockForge admin' : 'Your admin access was removed',
    role === 'admin' ? 'The primary admin granted you dashboard access.' : '', '/');
  audit(req.admin, 'user.role', u.username, { role });
  res.json({ ok: true, role });
});

/* ---------------- community moderation ---------------- */
router.get('/community', (req, res) => {
  res.json({
    posts: all(
      `SELECT p.id, p.channel, p.body, p.pinned, p.hidden, p.created_at, u.username
       FROM posts p JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT 120`
    ).map((p) => ({
      ...p, pinned: !!p.pinned, hidden: !!p.hidden,
      comments: get('SELECT COUNT(*) n FROM comments WHERE post_id = ?', p.id).n,
    })),
    comments: all(
      `SELECT c.id, c.body, c.hidden, c.created_at, u.username, c.post_id
       FROM comments c JOIN users u ON u.id = c.user_id ORDER BY c.id DESC LIMIT 60`
    ).map((c) => ({ ...c, hidden: !!c.hidden })),
  });
});

router.post('/community/posts/:id', (req, res) => {
  const p = get('SELECT * FROM posts WHERE id = ?', Number(req.params.id) || 0);
  if (!p) return res.status(404).json({ error: 'Post not found.' });
  const pinned = req.body.pinned == null ? p.pinned : (req.body.pinned ? 1 : 0);
  const hidden = req.body.hidden == null ? p.hidden : (req.body.hidden ? 1 : 0);
  run('UPDATE posts SET pinned = ?, hidden = ? WHERE id = ?', pinned, hidden, p.id);
  audit(req.admin, 'post.moderate', p.id, { pinned, hidden });
  res.json({ ok: true });
});

router.delete('/community/posts/:id', (req, res) => {
  run('DELETE FROM posts WHERE id = ?', Number(req.params.id) || 0);
  audit(req.admin, 'post.delete', req.params.id, {});
  res.json({ ok: true });
});

router.delete('/community/comments/:id', (req, res) => {
  run('DELETE FROM comments WHERE id = ?', Number(req.params.id) || 0);
  audit(req.admin, 'comment.delete', req.params.id, {});
  res.json({ ok: true });
});

router.post('/community/announce', U.asyncRoute(async (req, res) => {
  const body = U.clean(req.body.body, 1200);
  if (body.length < 2) return res.status(400).json({ error: 'Write an announcement first.' });
  const id = tx(() => {
    const r = run('INSERT INTO posts(user_id, channel, body, pinned) VALUES(?,?,?,1)', req.admin.id, 'general', body);
    const pid = Number(r.lastInsertRowid);
    for (const t of U.extractTags(body)) run('INSERT OR IGNORE INTO post_tags(post_id, tag) VALUES(?,?)', pid, t);
    return pid;
  });
  audit(req.admin, 'community.announce', id, {});
  res.json({ ok: true, id });
}));

/* ---------------- custom requests ---------------- */
router.get('/requests', (req, res) => {
  res.json({
    requests: all(
      `SELECT r.*, u.username, u.email FROM custom_requests r
       LEFT JOIN users u ON u.id = r.user_id ORDER BY
       CASE r.status WHEN 'new' THEN 0 WHEN 'reviewing' THEN 1 WHEN 'quoted' THEN 2 ELSE 3 END, r.id DESC LIMIT 200`
    ),
  });
});

router.patch('/requests/:ref', U.asyncRoute(async (req, res) => {
  const r = get('SELECT * FROM custom_requests WHERE ref = ?', req.params.ref);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  const status = ['new', 'reviewing', 'quoted', 'accepted', 'declined', 'done'].includes(req.body.status)
    ? req.body.status : r.status;
  const note = U.clean(req.body.admin_note, 1000);
  const quote = req.body.quote != null && req.body.quote !== ''
    ? Math.max(0, Math.round(Number(req.body.quote) * 100)) : r.quote_cents;
  run('UPDATE custom_requests SET status = ?, admin_note = ?, quote_cents = ? WHERE id = ?', status, note, quote, r.id);

  if (r.user_id) {
    N.notifyUser(r.user_id, 'custom', `Request ${r.ref}: ${status}`,
      quote ? `Quote: ${sym()}${(quote / 100).toFixed(2)}. ${note}` : note, '/custom.html#mine');
  }
  if (r.contact && (status === 'quoted' || status === 'declined')) {
    await N.sendEmail(r.contact, `[BlockForge] Custom request ${r.ref} - ${status}`,
      [`Your request "${r.title}" is now: ${status}.`,
        quote ? `Quote: ${sym()}${(quote / 100).toFixed(2)}` : '', '', note].join('\n'));
  }
  audit(req.admin, 'request.update', r.ref, { status, quote });
  res.json({ ok: true });
}));

/* ---------------- settings, outbox, audit ---------------- */
const EDITABLE = [
  'site_name', 'site_tagline', 'currency_symbol', 'payment_window_hours', 'support_channel',
  'notify_emails', 'notify_whatsapp', 'whatsapp_provider', 'callmebot_key',
  'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'smtp_from',
];

router.get('/settings', (req, res) => {
  const s = allSettings();
  res.json({
    settings: { ...s, smtp_pass: s.smtp_pass ? '********' : '' },
    payment_methods: paymentMethods(),
    env_overrides: {
      smtp: !!process.env.SMTP_HOST,
      whatsapp: !!process.env.WHATSAPP_PROVIDER,
      admin_path: !!process.env.ADMIN_PANEL_PATH,
    },
  });
});

router.put('/settings', (req, res) => {
  for (const k of EDITABLE) {
    if (req.body[k] === undefined) continue;
    if (k === 'smtp_pass' && req.body[k] === '********') continue;
    setSetting(k, U.clean(req.body[k], 400));
  }
  if (Array.isArray(req.body.payment_methods)) {
    const clean = req.body.payment_methods.slice(0, 8).map((m) => ({
      id: U.slugify(m.id || m.label),
      label: U.clean(m.label, 60),
      icon: U.clean(m.icon, 30) || 'iron',
      note: U.clean(m.note, 200),
      fields: (m.fields || []).slice(0, 8).map((f) => ({ k: U.clean(f.k, 40), v: U.clean(f.v, 120) })),
    })).filter((m) => m.label);
    setSetting('payment_methods', JSON.stringify(clean));
  }
  audit(req.admin, 'settings.update', '', {});
  res.json({ ok: true });
});

router.post('/settings/test-notify', U.asyncRoute(async (req, res) => {
  const fanout = await N.alertAdmins(
    '[BlockForge] Notification test',
    `Test fired by ${req.admin.username} at ${new Date().toISOString()}.\nIf you can read this, admin alerts work.`,
    '/'
  );
  res.json({ ok: true, fanout, targets: N.adminTargets() });
}));

router.get('/outbox', (req, res) => {
  res.json({ outbox: all('SELECT * FROM outbox ORDER BY id DESC LIMIT 80') });
});

router.get('/audit', (req, res) => {
  res.json({ audit: all('SELECT * FROM audit_log ORDER BY id DESC LIMIT 150') });
});

module.exports = router;
