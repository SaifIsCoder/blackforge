'use strict';
const express = require('express');
const { all, get, run, tx, audit } = require('../db');
const A = require('../auth');
const { clean, asyncRoute } = require('../util');

const router = express.Router();

const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s.]+\.[^@\s]+$/;

router.post('/register', asyncRoute(async (req, res) => {
  const username = clean(req.body.username, 16);
  const email = clean(req.body.email, 120).toLowerCase();
  const password = String(req.body.password || '');

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ error: 'Username must be 3-16 characters: letters, numbers, underscore.' });
  }
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'That email does not look right.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

  const skins = ['steve', 'alex', 'creeper', 'enderman', 'zombie', 'skeleton'];
  const hash = A.hashPassword(password);
  const { user, error } = await tx(async () => {
    if (await get('SELECT id FROM users WHERE lower(username) = lower(?)', username)) {
      return { error: 'That username is already taken.' };
    }
    if (await get('SELECT id FROM users WHERE email = ?', email)) {
      return { error: 'An account with that email already exists.' };
    }
    const r = await run(
      'INSERT INTO users(username, email, pass_hash, role, skin) VALUES(?,?,?,?,?)',
      username, email, hash, 'customer', skins[Math.floor(Math.random() * skins.length)]
    );
    const created = await get('SELECT * FROM users WHERE id = ?', Number(r.lastInsertRowid));
    await run('INSERT INTO notifications(user_id, kind, title, body, link) VALUES(?,?,?,?,?)',
      created.id, 'welcome', 'Welcome to BlockForge', 'Your account is ready. Browse the shop to get started.', '/scripts.html');
    return { user: created };
  });
  if (error) return res.status(409).json({ error });
  await A.createSession(res, user, 'customer');
  await audit(user, 'account.register', user.username, {});
  res.json({ user: A.publicUser(user) });
}));

router.post('/login', asyncRoute(async (req, res) => {
  const ident = clean(req.body.identifier || req.body.email, 120).toLowerCase();
  const password = String(req.body.password || '');
  const ip = req.ip || 'x';

  if (!await A.throttle('login:' + ip, 10, 300000)) {
    return res.status(429).json({ error: 'Too many attempts. Wait 5 minutes and try again.' });
  }
  const user = await get('SELECT * FROM users WHERE email = ? OR lower(username) = ?', ident, ident);

  // Admin accounts never authenticate through the public form - the response is
  // identical to a wrong password so the panel stays undiscoverable.
  if (!user || user.role === 'admin' || !A.verifyPassword(password, user.pass_hash)) {
    return res.status(401).json({ error: 'Wrong username or password.' });
  }
  if (user.banned) return res.status(403).json({ error: 'This account has been suspended.' });

  await A.createSession(res, user, 'customer');
  await audit(user, 'account.login', user.username, {});
  res.json({ user: A.publicUser(user) });
}));

router.post('/logout', asyncRoute(async (req, res) => {
  await A.destroySession(req, res, 'customer');
  res.json({ ok: true });
}));

router.get('/me', asyncRoute(async (req, res) => {
  if (!req.user) return res.json({ user: null, admin: null });
  const cart = (await get('SELECT COUNT(*) n FROM cart_items WHERE user_id = ?', req.user.id)).n;
  const unread = (await get('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND seen = 0', req.user.id)).n;
  const owned = (await get('SELECT COUNT(*) n FROM entitlements WHERE user_id = ? AND locked = 0', req.user.id)).n;
  res.json({
    user: A.publicUser(req.user),
    admin: req.admin ? { username: req.admin.username, is_primary: !!req.admin.is_primary } : null,
    cart_count: cart, unread, owned,
  });
}));

router.patch('/me', A.requireAuth, asyncRoute(async (req, res) => {
  const bio = clean(req.body.bio, 280);
  const skin = clean(req.body.skin, 20);
  const whatsapp = clean(req.body.whatsapp, 24);
  await run('UPDATE users SET bio = ?, skin = ?, whatsapp = ? WHERE id = ?', bio, skin, whatsapp, req.user.id);

  if (req.body.new_password) {
    if (!A.verifyPassword(String(req.body.current_password || ''), req.user.pass_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    if (String(req.body.new_password).length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    await run('UPDATE users SET pass_hash = ? WHERE id = ?', A.hashPassword(req.body.new_password), req.user.id);
    await run('DELETE FROM sessions WHERE user_id = ? AND scope = ?', req.user.id, 'customer');
    const fresh = await get('SELECT * FROM users WHERE id = ?', req.user.id);
    await A.createSession(res, fresh, 'customer');
  }
  res.json({ user: A.publicUser(await get('SELECT * FROM users WHERE id = ?', req.user.id)) });
}));

router.get('/notifications', A.requireAuth, asyncRoute(async (req, res) => {
  res.json({
    notifications: await all(
      'SELECT id, kind, title, body, link, seen, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40',
      req.user.id
    ),
  });
}));

router.post('/notifications/seen', A.requireAuth, asyncRoute(async (req, res) => {
  await run('UPDATE notifications SET seen = 1 WHERE user_id = ?', req.user.id);
  res.json({ ok: true });
}));

module.exports = router;
