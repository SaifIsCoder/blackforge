'use strict';
const crypto = require('crypto');
const { all, get, run } = require('./db');

const { directory } = require('./environment');
const suffix = directory ? '_' + directory : '';
const CUSTOMER_COOKIE = 'bf_sess' + suffix;
const ADMIN_COOKIE = 'bf_adm' + suffix;
const DAY = 86400000;

/* ---------- passwords (scrypt, no native deps) ---------- */
function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(plain), salt, 64, { N: 16384, r: 8, p: 1 });
  return 's1$' + salt.toString('hex') + '$' + key.toString('hex');
}
function verifyPassword(plain, stored) {
  try {
    const [v, saltHex, keyHex] = String(stored).split('$');
    if (v !== 's1') return false;
    const key = crypto.scryptSync(String(plain), Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(key, Buffer.from(keyHex, 'hex'));
  } catch { return false; }
}

/* ---------- cookies ---------- */
function parseCookies(req) {
  const out = Object.create(null);
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0,i).trim();
    if (name !== ADMIN_COOKIE && name !== CUSTOMER_COOKIE) continue;
    try { out[name] = decodeURIComponent(part.slice(i+1).trim()); }
    catch { /* Ignore malformed cookie values. */ }
  }
  return out;
}
function setCookie(res, name, value, maxAgeMs) {
  const bits = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (require('./environment').environment === 'production' || process.env.VERCEL || process.env.SECURE_COOKIES === '1') bits.push('Secure');
  appendCookie(res, bits.join('; '));
}
function clearCookie(res, name) {
  appendCookie(res, `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}
function appendCookie(res, str) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, str) : [str]);
}

/* ---------- sessions ---------- */
async function createSession(res, user, scope) {
  const token = crypto.randomBytes(32).toString('base64url');
  const days = scope === 'admin' ? 1 : 30;
  await run(
    'INSERT INTO sessions(token, user_id, scope, expires_at) VALUES(?,?,?,?)',
    token, user.id, scope, new Date(Date.now() + days * DAY).toISOString().slice(0, 19).replace('T', ' ')
  );
  setCookie(res, scope === 'admin' ? ADMIN_COOKIE : CUSTOMER_COOKIE, token, days * DAY);
  return token;
}
async function destroySession(req, res, scope) {
  const name = scope === 'admin' ? ADMIN_COOKIE : CUSTOMER_COOKIE;
  const token = parseCookies(req)[name];
  if (token) await run('DELETE FROM sessions WHERE token = ?', token);
  clearCookie(res, name);
}
async function userFromToken(token, scope) {
  if (!token) return null;
  const row = await get(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.scope = ? AND s.expires_at > datetime('now')`,
    token, scope
  );
  if (!row || row.banned || row.role !== scope) return null;
  return row;
}

/* Attaches req.user (customer scope) and req.admin (admin scope). */
async function attachUser(req, res, next) {
  const c = parseCookies(req);
  req.cookiesParsed = c;
  req.user = await userFromToken(c[CUSTOMER_COOKIE], 'customer');
  const adm = await userFromToken(c[ADMIN_COOKIE], 'admin');
  req.admin = adm && adm.role === 'admin' ? adm : null;
  next();
}

const requireAuth = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: 'You must be signed in.' });

const requireAdmin = (req, res, next) =>
  req.admin ? next() : res.status(404).json({ error: 'Not found.' });

const requirePrimary = (req, res, next) =>
  req.admin && req.admin.is_primary
    ? next()
    : res.status(403).json({ error: 'Only the primary admin can do this.' });

/* ---------- brute-force guard ---------- */
let cleanupAfter = 0;
async function throttle(key, max, windowMs) {
  const now = Date.now();
  if (now >= cleanupAfter) {
    cleanupAfter = now + 300000;
    await run('DELETE FROM rate_limits WHERE expires_at <= ?', now);
    await run("DELETE FROM sessions WHERE expires_at <= datetime('now')");
  }
  const { attempts } = await get(
    `INSERT INTO rate_limits(key, attempts, expires_at) VALUES(?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       attempts = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.attempts + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= ? THEN excluded.expires_at ELSE rate_limits.expires_at END
     RETURNING attempts`,
    key, now + windowMs, now, now
  );
  return attempts <= max;
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, username: u.username, email: u.email, role: u.role,
    is_primary: !!u.is_primary, skin: u.skin, bio: u.bio,
    whatsapp: u.whatsapp, created_at: u.created_at,
  };
}
async function adminRecipients() {
  return await all("SELECT id, username, email, whatsapp FROM users WHERE role = 'admin' AND banned = 0");
}

module.exports = {
  hashPassword, verifyPassword, parseCookies, setCookie, clearCookie,
  createSession, destroySession, attachUser,
  requireAuth, requireAdmin, requirePrimary, throttle,
  publicUser, adminRecipients, CUSTOMER_COOKIE, ADMIN_COOKIE,
};
