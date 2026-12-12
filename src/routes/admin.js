'use strict';
const express = require('express');
const { all, get, run, tx, setSetting, allSettings, audit } = require('../db');
const { storeFile, uploadLimit } = require('../files');
const { hostedMethod } = require('../order-payment');
const { orderMetadata } = require('../orders');
const A = require('../auth');
const U = require('../util');
const N = require('../notify');

const router = express.Router();

/* ---------------- hidden admin authentication ---------------- */
router.post('/login', U.asyncRoute(async (req, res) => {
  const ident = U.clean(req.body.identifier, 120).toLowerCase();
  const password = String(req.body.password || '');
  if (!await A.throttle('adm:' + (req.ip || 'x'), 6, 600000)) {
    return res.status(429).json({ error: 'Locked out. Try again in 10 minutes.' });
  }
  const user = await get(
    "SELECT * FROM users WHERE role = 'admin' AND (email = ? OR lower(username) = ?)", ident, ident
  );
  if (!user || user.banned || !A.verifyPassword(password, user.pass_hash)) {
    return res.status(401).json({ error: 'Access denied.' });
  }
  await A.createSession(res, user, 'admin');
  await audit(user, 'admin.login', user.username, { ip: req.ip });
  res.json({ admin: A.publicUser(user) });
}));

router.post('/logout', U.asyncRoute(async (req, res) => {
  await A.destroySession(req, res, 'admin');
  res.json({ ok: true });
}));

router.get('/me', (req, res) => {
  if (!req.admin) return res.status(401).json({ admin: null });
  res.json({ admin: A.publicUser(req.admin) });
});

/* everything below requires an admin session */
router.use(A.requireAdmin);
require('../media').mount(router);

/* ---------------- overview ---------------- */
router.get('/overview', U.asyncRoute(async (req, res) => {
  await U.expireSales();
  res.json({
    pending_orders: (await get("SELECT COUNT(*) n FROM orders WHERE adjustment <> 'none' OR status = 'awaiting_verification'")).n,
    awaiting_payment: (await get("SELECT COUNT(*) n FROM orders WHERE status = 'awaiting_payment'")).n,
    new_requests: (await get("SELECT COUNT(*) n FROM custom_requests WHERE status = 'new'")).n,
    scripts: (await get('SELECT COUNT(*) n FROM scripts WHERE active=1')).n,
    on_sale: (await get('SELECT COUNT(*) n FROM scripts WHERE on_sale = 1')).n,
    customers: (await get("SELECT COUNT(*) n FROM users WHERE role = 'customer'")).n,
    admins: (await get("SELECT COUNT(*) n FROM users WHERE role = 'admin'")).n,
    posts: (await get('SELECT COUNT(*) n FROM posts WHERE hidden = 0')).n,
    exceptions: await all("SELECT event_id,kind,outcome,received_at FROM payment_events WHERE outcome IN ('retry','mismatch','duplicate_charge','late_payment') ORDER BY received_at DESC LIMIT 20"),
    revenue: await all(`SELECT currency,payment_environment,SUM(total_cents-refunded_cents) AS amount
      FROM orders WHERE status='paid' AND currency IS NOT NULL AND adjustment NOT IN ('disputed','lost')
      GROUP BY currency,payment_environment`),
    top: await all(
      `SELECT s.title, s.slug, COUNT(oi.id) sales FROM order_items oi
       JOIN orders o ON o.id = oi.order_id AND o.status = 'paid' AND o.adjustment IN ('none','partial')
       JOIN scripts s ON s.id = oi.script_id GROUP BY s.id ORDER BY sales DESC LIMIT 5`
    ),
    alerts: await all(`SELECT title,body,created_at FROM notifications WHERE user_id=? AND kind='custom'
      AND EXISTS (SELECT 1 FROM custom_requests r WHERE r.ref=notifications.body AND r.deleted_at IS NULL
        AND (r.assigned_admin_id IS NULL OR r.assigned_admin_id=? OR ?=1)) ORDER BY id DESC LIMIT 10`,
      req.admin.id,req.admin.id,req.admin.is_primary),
    recent_audit: await all('SELECT actor_name, action, target, created_at FROM audit_log ORDER BY id DESC LIMIT 12'),
  });
}));

/* ---------------- scripts ---------------- */
router.get('/scripts', U.asyncRoute(async (req, res) => {
  const rows = await all('SELECT * FROM scripts ORDER BY id DESC');
  res.json({ scripts: await U.scriptRows(rows), upload_limit_mb: uploadLimit });
}));

async function writeFeatures(scriptId, features) {
  await run('DELETE FROM features WHERE script_id = ?', scriptId);
  for (const [i, f] of (features || []).slice(0, 12).entries()) {
    const title = U.clean(f.title, 80);
    if (!title) continue;
    await run('INSERT INTO features(script_id, icon, title, body, sort) VALUES(?,?,?,?,?)',
      scriptId, U.clean(f.icon, 30) || 'emerald', title, U.clean(f.body, 300), i);
  }
}

function scriptFields(b) {
  return {
    title: U.clean(b.title, 100),
    tagline: U.clean(b.tagline, 160),
    description: U.clean(b.description, 8000),
    install_notes: U.clean(b.install_notes, 4000),
    price_cents: U.priceCents(b.price ?? 0),
    category: U.clean(b.category, 40) || 'utility',
    platform: U.clean(b.platform, 60) || 'Paper / Spigot',
    version: U.clean(b.version, 20) || '1.0.0',
    mc_versions: U.clean(b.mc_versions, 40) || '1.20 - 1.21',
    icon: U.clean(b.icon, 30) || 'diamond',
    rarity: ['common', 'rare', 'epic', 'legendary'].includes(b.rarity) ? b.rarity : 'common',
    featured: b.featured ? 1 : 0,
    active: b.active === false || b.active === 0 ? 0 : 1,
  };
}

router.post('/scripts', U.asyncRoute(async (req, res) => {
  const f = scriptFields(req.body);
  if (!f.title || !Number.isSafeInteger(f.price_cents) || f.price_cents<0 || f.price_cents>99999999) {
    return res.status(400).json({error:'Enter a plugin name and a valid nonnegative price.'});
  }

  let slug = U.slugify(req.body.slug || f.title);
  let n = 1;
  while (await get('SELECT 1 FROM scripts WHERE slug = ?', slug)) slug = `${U.slugify(f.title)}-${++n}`;

  const id = await tx(async () => {
    const { id: sid } = await get(
      `INSERT INTO scripts(slug, title, tagline, description, install_notes, price_cents, category,
        platform, version, mc_versions, icon, rarity, featured, active, file_name)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
      slug, f.title, f.tagline, f.description, f.install_notes, f.price_cents, f.category,
      f.platform, f.version, f.mc_versions, f.icon, f.rarity, f.featured, f.active, `${slug}.zip`
    );
    await writeFeatures(sid, req.body.features);
    return sid;
  });
  await audit(req.admin, 'script.create', slug, {});
  res.json({ script: await U.scriptRow(await get('SELECT * FROM scripts WHERE id = ?', id)) });
}));

router.patch('/scripts/:id', U.asyncRoute(async (req, res) => {
  const result = await tx(async () => {
    const s = await get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
    if (!s) return null;
    const f = scriptFields({ ...s, ...req.body, price: req.body.price != null ? req.body.price : s.price_cents / 100 });
    if (!f.title || !Number.isSafeInteger(f.price_cents) || f.price_cents<0 || f.price_cents>99999999) {
      return {error:'Enter a plugin name and a valid nonnegative price.'};
    }
    await run(
      `UPDATE scripts SET title=?, tagline=?, description=?, install_notes=?, price_cents=?, category=?,
        platform=?, version=?, mc_versions=?, icon=?, rarity=?, featured=?, active=?, updated_at=datetime('now')
       WHERE id = ?`,
      f.title, f.tagline, f.description, f.install_notes, f.price_cents, f.category, f.platform,
      f.version, f.mc_versions, f.icon, f.rarity, f.featured, f.active, s.id
    );
    if (Array.isArray(req.body.features)) await writeFeatures(s.id, req.body.features);
    await audit(req.admin, 'script.update', s.slug, {});
    if (s.on_sale && s.sale_cents>=f.price_cents) await run('UPDATE scripts SET on_sale=0 WHERE id=?',s.id);
    return {script:await U.scriptRow(await get('SELECT * FROM scripts WHERE id=?',s.id))};
  });
  if(!result) return res.status(404).json({error:'Plugin not found.'});
  res.status(result.error?400:200).json(result);
}));

router.delete('/scripts/:id', U.asyncRoute(async (req, res) => {
  const result = await tx(async () => {
    const s = await get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
    if (!s) return null;
    const referenced = await get(`SELECT 1 WHERE EXISTS (SELECT 1 FROM order_items WHERE script_id=?)
      OR EXISTS (SELECT 1 FROM entitlements WHERE script_id=?) OR EXISTS (SELECT 1 FROM reviews WHERE script_id=?)
      OR EXISTS (SELECT 1 FROM cart_items WHERE script_id=?)`, s.id, s.id, s.id, s.id);
    if (referenced) {
      await run('UPDATE scripts SET active = 0, featured = 0, on_sale = 0 WHERE id = ?', s.id);
      await audit(req.admin, 'script.retire', s.slug, {});
      return { ok: true, retired: true, message: 'Retired to preserve existing customer records.' };
    }
    await run('DELETE FROM scripts WHERE id = ?', s.id);
    await audit(req.admin, 'script.delete', s.slug, {});
    return { ok: true, deleted: true };
  });
  if (!result) return res.status(404).json({ error: 'Plugin not found.' });
  res.json(result);
}));

/* sale on / off - the shop and Sales page follow this flag automatically */
router.post('/scripts/:id/sale', U.asyncRoute(async (req, res) => {
  const s = await get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Plugin not found.' });
  const cents = U.priceCents(req.body.sale_price);
  if (!Number.isFinite(cents) || cents < 0) return res.status(400).json({ error: 'Enter a valid sale price.' });
  if (cents >= s.price_cents) return res.status(400).json({ error: 'The sale price must be lower than the normal price.' });
  let ends = U.clean(req.body.sale_ends, 30) || null;
  if(ends) {
    if(!/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(ends)) return res.status(400).json({error:'Use YYYY-MM-DD HH:MM in UTC.'});
    if(ends.length===16) ends+=':00';
    const date=new Date(ends.replace(' ','T')+'Z');
    if(!(date.getTime()>Date.now()) || date.toISOString().slice(0,19).replace('T',' ')!==ends)
      return res.status(400).json({error:'Choose a valid future sale end in UTC.'});
  }
  await run("UPDATE scripts SET on_sale = 1, sale_cents = ?, sale_ends = ?, updated_at = datetime('now') WHERE id = ?",
    cents, ends, s.id);
  await audit(req.admin, 'script.sale.on', s.slug, { cents, ends });
  res.json({ script: await U.scriptRow(await get('SELECT * FROM scripts WHERE id = ?', s.id)) });
}));

router.delete('/scripts/:id/sale', U.asyncRoute(async (req, res) => {
  const s = await get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Plugin not found.' });
  await run("UPDATE scripts SET on_sale = 0, sale_cents = NULL, sale_ends = NULL, updated_at = datetime('now') WHERE id = ?", s.id);
  await audit(req.admin, 'script.sale.off', s.slug, {});
  res.json({ script: await U.scriptRow(await get('SELECT * FROM scripts WHERE id = ?', s.id)) });
}));

router.post('/scripts/:id/file', U.asyncRoute(async (req, res) => {
  const s = await get('SELECT * FROM scripts WHERE id = ?', Number(req.params.id) || 0);
  if (!s) return res.status(404).json({ error: 'Plugin not found.' });
  const raw = String(req.body.file || '');
  const m = /^data:([\w.+-]+\/[\w.+-]+)?;base64,/.exec(raw);
  if (!m) return res.status(400).json({ error: 'Upload a file.' });
  const buf = Buffer.from(raw.slice(m[0].length), 'base64');
  if (buf.length > uploadLimit * 1024 * 1024) return res.status(413).json({ error: `Files must be under ${uploadLimit} MB.` });
  const filename = U.clean(req.body.filename, 80).replace(/[^A-Za-z0-9._-]/g, '_');
  const name = filename && !/^\.+$/.test(filename) ? filename : `${s.slug}.zip`;
  if (!/\.(zip|jar)$/i.test(name)||!await require('../delivery').validArchive(buf)) return res.status(400).json({error:'Invalid ZIP or JAR.'});
  const key = await storeFile('scripts', name, buf, 'application/octet-stream');
  await run('UPDATE scripts SET file_name = ? WHERE id = ?', key, s.id);
  await audit(req.admin, 'script.file', s.slug, { name, bytes: buf.length });
  res.json({ ok: true, file_name: name, bytes: buf.length });
}));

/* ---------------- orders ---------------- */
router.get('/orders', U.asyncRoute(async (req, res) => {
  const status = U.clean(req.query.status, 30);
  let sql = `SELECT o.*, u.username, u.email FROM orders o JOIN users u ON u.id = o.user_id`;
  const params = [];
  sql += ` WHERE (o.order_type='plugin' OR ?=1 OR EXISTS (SELECT 1 FROM custom_orders c
    JOIN custom_requests r ON r.id=c.request_id WHERE c.order_id=o.id AND r.assigned_admin_id=?))`;
  params.push(req.admin.is_primary,req.admin.id);
  if (status && status !== 'all') { sql += ' AND o.status = ?'; params.push(status); }
  const offset=Math.max(0,Math.min(1000000,parseInt(req.query.offset,10)||0));
  sql += ` ORDER BY CASE o.status WHEN 'awaiting_verification' THEN 0 WHEN 'awaiting_payment' THEN 1 ELSE 2 END, o.id DESC LIMIT 201 OFFSET ?`;
  const page=await all(sql,...params,offset);
  res.json({
    more:page.length>200,
    orders: (await Promise.all(page.slice(0,200).map(async (o) => ({
      ...orderMetadata(o), ref: o.ref, status: o.status, total_cents: o.total_cents, method: o.method,
      hosted_provider: hostedMethod(o)?.id || null,
      txn_ref: o.txn_ref, note: o.note, admin_note: o.admin_note, proof_file: o.proof_file,
      created_at: o.created_at, claimed_at: o.claimed_at, verified_at: o.verified_at,
      user: { id: o.user_id, username: o.username, email: o.email },
      items: await require('../orders').orderLines(o),
    })))),
  });
}));

router.post('/orders/:ref/reconcile', U.asyncRoute(async (req,res) => {
  const o = await get("SELECT * FROM orders WHERE ref=? AND payment_provider='stripe' AND payment_environment='test'",req.params.ref);
  if(o?.order_type==='custom' && !req.admin.is_primary && !await get(`SELECT 1 FROM custom_orders c
    JOIN custom_requests r ON r.id=c.request_id WHERE c.order_id=? AND r.assigned_admin_id=?`,o.id,req.admin.id)) return res.sendStatus(404);
  const stripe = require('../stripe');
  if (!o || !require('../environment').STRIPE_TEST_MODE || !stripe.testConfig()) return res.sendStatus(409);
  await stripe.confirmCheckout(stripe.testConfig(),o);
  await audit(req.admin,'payment.reconcile',o.ref);
  res.json({ok:true});
}));

router.get('/users', U.asyncRoute(async (req, res) => {
  const q = U.clean(req.query.q, 60).toLowerCase();
  const rows = await all(
    `SELECT * FROM users ${q ? 'WHERE lower(username) LIKE ? OR lower(email) LIKE ?' : ''} ORDER BY role DESC, id DESC LIMIT 300`,
    ...(q ? [`%${q}%`, `%${q}%`] : [])
  );
  res.json({
    users: (await Promise.all(rows.map(async (u) => ({
      id: u.id, username: u.username, email: u.email, role: u.role,
      is_primary: !!u.is_primary, banned: !!u.banned, skin: u.skin,
      whatsapp: u.whatsapp, created_at: u.created_at,
      owned: (await get('SELECT COUNT(*) n FROM entitlements WHERE user_id = ?', u.id)).n,
      spending: await all(`SELECT payment_environment,currency,SUM(total_cents-refunded_cents) amount FROM orders
        WHERE user_id=? AND status='paid' AND currency IS NOT NULL AND adjustment NOT IN ('disputed','lost')
        GROUP BY payment_environment,currency`,u.id),
    })))),
  });
}));

router.get('/users/:id/entitlements', U.asyncRoute(async (req, res) => {
  const uid = Number(req.params.id) || 0;
  res.json({
    entitlements: (await all(
      `SELECT s.id script_id, s.title, s.slug, s.icon, e.locked, e.source, e.granted_at
       FROM entitlements e JOIN scripts s ON s.id = e.script_id WHERE e.user_id = ? ORDER BY e.granted_at DESC`,
      uid
    )).map((e) => ({ ...e, locked: !!e.locked })),
    catalogue: await all('SELECT id, title, slug, icon FROM scripts ORDER BY title'),
  });
}));

router.post('/users/:id/grant', U.asyncRoute(async (req, res) => {
  const uid = Number(req.params.id) || 0;
  const sid = Number(req.body.script_id) || 0;
  const u = await get('SELECT * FROM users WHERE id = ?', uid);
  const s = await get('SELECT * FROM scripts WHERE id = ?', sid);
  if (!u || !s) return res.status(404).json({ error: 'User or plugin not found.' });
  const grant = await run(
    `INSERT INTO entitlements(user_id, script_id, source, granted_by, locked) VALUES(?,?,'grant',?,0)
     ON CONFLICT(user_id, script_id) DO NOTHING`,
    uid, sid, req.admin.id
  );
  if (!grant.changes) return res.status(409).json({ error: 'Already owned. Use the explicit unlock action for locked access.' });
  await N.notifyUser(uid, 'unlock', 'A plugin was added to your Library', `${s.title} is now available to download.`, '/account.html#library');
  await audit(req.admin, 'entitlement.grant', `${u.username}/${s.slug}`, {});
  res.json({ ok: true });
}));

/* lock / unlock one script for one specific user */
router.post('/users/:id/lock', U.asyncRoute(async (req, res) => {
  const uid = Number(req.params.id) || 0;
  const sid = Number(req.body.script_id) || 0;
  if (typeof req.body.locked !== 'boolean') return res.status(400).json({ error: 'Specify the lock state.' });
  const locked = req.body.locked ? 1 : 0;
  const u = await get('SELECT * FROM users WHERE id = ?', uid);
  const s = await get('SELECT * FROM scripts WHERE id = ?', sid);
  if (!u || !s) return res.status(404).json({ error: 'User or plugin not found.' });
  if (!await get('SELECT 1 FROM entitlements WHERE user_id = ? AND script_id = ?', uid, sid)) {
    return res.status(404).json({ error: 'That user does not have this plugin.' });
  }
  await run('UPDATE entitlements SET locked = ? WHERE user_id = ? AND script_id = ?', locked, uid, sid);
  await N.notifyUser(uid, locked ? 'warn' : 'unlock',
    locked ? `${s.title} was locked` : `${s.title} was unlocked`,
    locked ? 'Contact support if you think this is a mistake.' : 'You can download it again from your Library.',
    '/account.html#library');
  await audit(req.admin, locked ? 'entitlement.lock' : 'entitlement.unlock', `${u.username}/${s.slug}`, {});
  res.json({ ok: true, locked: !!locked });
}));

router.delete('/users/:id/entitlements/:scriptId', U.asyncRoute(async (req, res) => {
  await run('DELETE FROM entitlements WHERE user_id = ? AND script_id = ?',
    Number(req.params.id) || 0, Number(req.params.scriptId) || 0);
  await audit(req.admin, 'entitlement.revoke', `${req.params.id}/${req.params.scriptId}`, {});
  res.json({ ok: true });
}));

router.post('/users/:id/ban', U.asyncRoute(async (req, res) => {
  const u = await get('SELECT * FROM users WHERE id = ?', Number(req.params.id) || 0);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  if (u.is_primary) return res.status(403).json({ error: 'The primary admin cannot be suspended.' });
  if (u.role === 'admin' && !req.admin.is_primary) {
    return res.status(403).json({ error: 'Only the primary admin can suspend another admin.' });
  }
  const banned = req.body.banned ? 1 : 0;
  await run('UPDATE users SET banned = ? WHERE id = ?', banned, u.id);
  if (banned) await run('DELETE FROM sessions WHERE user_id = ?', u.id);
  await audit(req.admin, banned ? 'user.ban' : 'user.unban', u.username, {});
  res.json({ ok: true, banned: !!banned });
}));

/* only the primary admin hands out or removes admin status */
router.post('/users/:id/role', A.requirePrimary, U.asyncRoute(async (req, res) => {
  const u = await get('SELECT * FROM users WHERE id = ?', Number(req.params.id) || 0);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  if (u.is_primary) return res.status(403).json({ error: 'The primary admin role cannot be changed.' });
  const role = req.body.role === 'admin' ? 'admin' : 'customer';
  await run('UPDATE users SET role = ? WHERE id = ?', role, u.id);
  // switching role invalidates every existing session for that account
  await run('DELETE FROM sessions WHERE user_id = ?', u.id);
  if (role === 'admin' && req.body.whatsapp) {
    await run('UPDATE users SET whatsapp = ? WHERE id = ?', U.clean(req.body.whatsapp, 24), u.id);
  }
  await N.notifyUser(u.id, 'info',
    role === 'admin' ? 'You are now a BlockForge admin' : 'Your admin access was removed',
    role === 'admin' ? 'The primary admin granted you dashboard access.' : '', '/');
  await audit(req.admin, 'user.role', u.username, { role });
  res.json({ ok: true, role });
}));

/* ---------------- community moderation ---------------- */
router.get('/community', U.asyncRoute(async (req, res) => {
  res.json({
    posts: (await Promise.all((await all(
      `SELECT p.id, p.channel, p.body, p.pinned, p.hidden, p.created_at, u.username
       FROM posts p JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT 120`
    )).map(async (p) => ({
      ...p, pinned: !!p.pinned, hidden: !!p.hidden,
      comments: (await get('SELECT COUNT(*) n FROM comments WHERE post_id = ?', p.id)).n,
    })))),
    comments: (await all(
      `SELECT c.id, c.body, c.hidden, c.created_at, u.username, c.post_id
       FROM comments c JOIN users u ON u.id = c.user_id ORDER BY c.id DESC LIMIT 60`
    )).map((c) => ({ ...c, hidden: !!c.hidden })),
  });
}));

router.post('/community/posts/:id', U.asyncRoute(async (req, res) => {
  const p = await get('SELECT * FROM posts WHERE id = ?', Number(req.params.id) || 0);
  if (!p) return res.status(404).json({ error: 'Post not found.' });
  const pinned = req.body.pinned == null ? p.pinned : (req.body.pinned ? 1 : 0);
  const hidden = req.body.hidden == null ? p.hidden : (req.body.hidden ? 1 : 0);
  await run('UPDATE posts SET pinned = ?, hidden = ? WHERE id = ?', pinned, hidden, p.id);
  await audit(req.admin, 'post.moderate', p.id, { pinned, hidden });
  res.json({ ok: true });
}));

router.delete('/community/posts/:id', U.asyncRoute(async (req, res) => {
  await run('DELETE FROM posts WHERE id = ?', Number(req.params.id) || 0);
  await audit(req.admin, 'post.delete', req.params.id, {});
  res.json({ ok: true });
}));

router.delete('/community/comments/:id', U.asyncRoute(async (req, res) => {
  await run('DELETE FROM comments WHERE id = ?', Number(req.params.id) || 0);
  await audit(req.admin, 'comment.delete', req.params.id, {});
  res.json({ ok: true });
}));

router.post('/community/announce', U.asyncRoute(async (req, res) => {
  const body = U.clean(req.body.body, 1200);
  if (body.length < 2) return res.status(400).json({ error: 'Write an announcement first.' });
  const id = await tx(async () => {
    const { id: pid } = await get('INSERT INTO posts(user_id, channel, body, pinned) VALUES(?,?,?,1) RETURNING id', req.admin.id, 'general', body);
    for (const t of U.extractTags(body)) await run('INSERT INTO post_tags(post_id, tag) VALUES(?,?) ON CONFLICT DO NOTHING', pid, t);
    return pid;
  });
  await audit(req.admin, 'community.announce', id, {});
  res.json({ ok: true, id });
}));

/* ---------------- custom requests ---------------- */
router.use('/requests',require('./requests')(true));

/* ---------------- settings, outbox, audit ---------------- */
const EDITABLE = [
  'site_name', 'site_tagline', 'currency_symbol', 'support_channel',
  'notify_emails', 'notify_whatsapp', 'whatsapp_provider', 'callmebot_key',
  'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'smtp_from',
];

router.get('/settings', A.requirePrimary, U.asyncRoute(async (req, res) => {
  const values = await allSettings();
  const s = Object.fromEntries(EDITABLE.map(k=>[k,values[k]]));
  if(s.callmebot_key) s.callmebot_key='********';
  res.json({
    settings: { ...s, smtp_pass: s.smtp_pass ? '********' : '' },

    env_overrides: {
      smtp: !!process.env.SMTP_HOST,
      whatsapp: !!process.env.WHATSAPP_PROVIDER,
      admin_path: !!process.env.ADMIN_PANEL_PATH,
    },
  });
}));

router.put('/settings', A.requirePrimary, U.asyncRoute(async (req, res) => {
  for (const k of EDITABLE) {
    if (req.body[k] === undefined) continue;
    if (['smtp_pass','callmebot_key'].includes(k) && req.body[k] === '********') continue;
    await setSetting(k, U.clean(req.body[k], 400));
  }
  await audit(req.admin, 'settings.update', '', {});
  res.json({ ok: true });
}));

router.post('/settings/test-notify', A.requirePrimary, U.asyncRoute(async (req, res) => {
  const fanout = await N.alertAdmins(
    '[BlockForge] Notification test',
    `Test fired by ${req.admin.username} at ${new Date().toISOString()}.\nIf you can read this, admin alerts work.`,
    '/'
  );
  res.json({ ok: true, fanout, targets: await N.adminTargets() });
}));

router.get('/outbox', A.requirePrimary, U.asyncRoute(async (req, res) => {
  res.json({ outbox: await all('SELECT * FROM outbox ORDER BY id DESC LIMIT 80') });
}));

router.get('/audit', A.requirePrimary, U.asyncRoute(async (req, res) => {
  res.json({ audit: await all('SELECT * FROM audit_log ORDER BY id DESC LIMIT 150') });
}));

module.exports = router;
