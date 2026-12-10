'use strict';
const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('node:async_hooks');
const { pathToFileURL } = require('node:url');
const { createClient } = require('@libsql/client');
const { createClient: createHttpClient } = require('@libsql/client/http');
const { createPostgres } = require('./postgres');

const SAFEPAY_SANDBOX = process.env.SAFEPAY_SANDBOX === '1';
const STRIPE_TEST_MODE = process.env.STRIPE_TEST_MODE === '1';
if (SAFEPAY_SANDBOX && STRIPE_TEST_MODE) throw new Error('Enable one payment sandbox at a time.');
const sandboxDirectory = STRIPE_TEST_MODE ? 'stripe-test' : SAFEPAY_SANDBOX ? 'safepay-sandbox' : '';
const DATA_DIR = path.join(__dirname, '..', 'data', sandboxDirectory);
const STORAGE_DIR = sandboxDirectory ? DATA_DIR : path.join(__dirname, '..', 'storage');
const databaseUrl = process.env.TURSO_DATABASE_URL;
const databaseToken = process.env.TURSO_AUTH_TOKEN;
const postgresUrl = process.env.SUPABASE_DB_URL;
const remoteDatabase = Boolean(postgresUrl || databaseUrl);
if (process.env.VERCEL && !postgresUrl && (!databaseUrl || !databaseToken || !/^(libsql|https):\/\//.test(databaseUrl))) {
  throw new Error('Vercel requires SUPABASE_DB_URL or the Turso database credentials.');
}
if (!remoteDatabase) fs.mkdirSync(DATA_DIR, { recursive: true });
const db = postgresUrl ? createPostgres(postgresUrl)
  : databaseUrl ? createHttpClient({ url: databaseUrl, authToken: databaseToken })
    : createClient({ url: pathToFileURL(path.join(DATA_DIR, 'blockforge.db')).href });
const transactions = new AsyncLocalStorage();

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT NOT NULL UNIQUE,
  email       TEXT NOT NULL UNIQUE,
  pass_hash   TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'customer',   -- customer | admin
  is_primary  INTEGER NOT NULL DEFAULT 0,
  skin        TEXT NOT NULL DEFAULT 'steve',
  bio         TEXT NOT NULL DEFAULT '',
  whatsapp    TEXT NOT NULL DEFAULT '',
  banned      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope       TEXT NOT NULL DEFAULT 'customer',   -- customer | admin
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key        TEXT PRIMARY KEY,
  attempts   INTEGER NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS scripts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  slug           TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  tagline        TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  install_notes  TEXT NOT NULL DEFAULT '',
  price_cents    INTEGER NOT NULL DEFAULT 0,
  sale_cents     INTEGER,
  on_sale        INTEGER NOT NULL DEFAULT 0,
  sale_ends      TEXT,
  category       TEXT NOT NULL DEFAULT 'utility',
  platform       TEXT NOT NULL DEFAULT 'Paper / Spigot',
  version        TEXT NOT NULL DEFAULT '1.0.0',
  mc_versions    TEXT NOT NULL DEFAULT '1.20 - 1.21',
  icon           TEXT NOT NULL DEFAULT 'diamond',
  rarity         TEXT NOT NULL DEFAULT 'common',  -- common | rare | epic | legendary
  featured       INTEGER NOT NULL DEFAULT 0,
  active         INTEGER NOT NULL DEFAULT 1,
  downloads      INTEGER NOT NULL DEFAULT 0,
  file_name      TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS features (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  script_id  INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  icon       TEXT NOT NULL DEFAULT 'emerald',
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  sort       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  script_id  INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  added_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, script_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ref          TEXT NOT NULL UNIQUE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'awaiting_payment',
  total_cents  INTEGER NOT NULL DEFAULT 0,
  method       TEXT NOT NULL DEFAULT '',
  txn_ref      TEXT NOT NULL DEFAULT '',
  proof_file   TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  admin_note   TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  claimed_at   TEXT,
  verified_at  TEXT,
  verified_by  INTEGER
);

CREATE TABLE IF NOT EXISTS order_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  script_id   INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  price_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS safepay_payments (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  tracker  TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS stripe_checkout_attempts (
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  attempt    INTEGER NOT NULL,
  session_id TEXT UNIQUE,
  state      TEXT NOT NULL DEFAULT 'creating',
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (order_id, attempt)
);

CREATE TABLE IF NOT EXISTS entitlements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  script_id   INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  order_id    INTEGER,
  source      TEXT NOT NULL DEFAULT 'purchase',
  locked      INTEGER NOT NULL DEFAULT 0,
  granted_by  INTEGER,
  granted_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, script_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  script_id  INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  hidden     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, script_id)
);

CREATE TABLE IF NOT EXISTS posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel    TEXT NOT NULL DEFAULT 'general',
  body       TEXT NOT NULL,
  pinned     INTEGER NOT NULL DEFAULT 0,
  hidden     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS post_tags (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag     TEXT NOT NULL,
  PRIMARY KEY (post_id, tag)
);

CREATE TABLE IF NOT EXISTS post_likes (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  hidden     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS custom_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ref          TEXT NOT NULL UNIQUE,
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  contact      TEXT NOT NULL DEFAULT '',
  title        TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'plugin',
  platform     TEXT NOT NULL DEFAULT 'Paper / Spigot',
  mc_version   TEXT NOT NULL DEFAULT '1.21',
  budget_cents INTEGER NOT NULL DEFAULT 0,
  deadline     TEXT NOT NULL DEFAULT '',
  description  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'new',  -- new | reviewing | quoted | accepted | declined | done
  quote_cents  INTEGER,
  admin_note   TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT 'info',
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT NOT NULL DEFAULT '',
  seen       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   INTEGER,
  actor_name TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL,
  target     TEXT NOT NULL DEFAULT '',
  meta       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS outbox (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  channel    TEXT NOT NULL,          -- email | whatsapp
  target     TEXT NOT NULL,
  subject    TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'queued',  -- queued | sent | failed | simulated
  error      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_orders_user   ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_ent_user      ON entitlements(user_id);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tags_tag      ON post_tags(tag);
CREATE INDEX IF NOT EXISTS idx_notif_user    ON notifications(user_id, seen);
CREATE INDEX IF NOT EXISTS idx_sessions_exp  ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_rate_limits_exp ON rate_limits(expires_at);
`;

/* ---------- tiny query helpers ---------- */
let initialization;
function initialize() {
  initialization ??= db.executeMultiple(schema).catch((error) => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}
async function execute(sql, args) {
  const transaction = transactions.getStore();
  if (!transaction) await initialize();
  return (transaction || db).execute({ sql, args });
}
async function all(sql, ...args) {
  return (await execute(sql, args)).rows;
}
async function get(sql, ...args) {
  return (await all(sql, ...args))[0];
}
async function run(sql, ...args) {
  const { rowsAffected, lastInsertRowid } = await execute(sql, args);
  return { changes: rowsAffected, lastInsertRowid };
}
async function commitTransaction(fn) {
  await initialize();
  const transaction = await db.transaction('write');
  try {
    const result = await transactions.run(transaction, fn);
    await transaction.commit();
    return result;
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {
      // Preserve the original failure if the remote transaction is already closed.
    }
    throw error;
  } finally {
    transaction.close();
  }
}

async function tx(fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await commitTransaction(fn);
    } catch (error) {
      if (!postgresUrl || attempt >= 2 || !['40001', '40P01'].includes(error.code)) throw error;
    }
  }
}

/* ---------- settings ---------- */
const DEFAULT_SETTINGS = {
  site_name: 'BlockForge',
  site_tagline: 'Premium Minecraft scripts, forged block by block.',
  currency: SAFEPAY_SANDBOX ? 'PKR' : 'USD',
  currency_symbol: SAFEPAY_SANDBOX ? 'PKR ' : '$',
  payment_window_hours: '24',
  support_channel: 'https://discord.gg/blockforge',
  payment_methods: JSON.stringify([
    { id: 'bank', label: 'Bank Transfer', icon: 'iron', fields: [
      { k: 'Bank', v: 'Meridian Bank' },
      { k: 'Account name', v: 'BlockForge Studio' },
      { k: 'Account no.', v: '0123 4567 8901' },
      { k: 'IBAN', v: 'PK00 MRDN 0000 0123 4567 8901' },
    ], note: 'Use your Order Reference as the transfer description.' },
    { id: 'easypaisa', label: 'Easypaisa', icon: 'emerald', fields: [
      { k: 'Account title', v: 'BlockForge Studio' },
      { k: 'Number', v: '0300-1234567' },
    ], note: 'Send the exact total, then paste the TID below.' },
    { id: 'paypal', label: 'PayPal', icon: 'lapis', fields: [
      { k: 'PayPal', v: 'pay@blockforge.gg' },
    ], note: 'Send as "Goods & Services". Put the reference in the note.' },
    { id: 'crypto', label: 'USDT (TRC-20)', icon: 'gold', fields: [
      { k: 'Network', v: 'TRON / TRC-20' },
      { k: 'Address', v: 'TQ5nBf9k2xVJ4wCg7mHs1YpZ8dLr3AqNvE' },
    ], note: 'Network fees are on the sender.' },
  ]),
  notify_emails: '',
  notify_whatsapp: '',
  whatsapp_provider: 'none',       // none | callmebot | meta | twilio
  smtp_host: '', smtp_port: '587', smtp_user: '', smtp_pass: '', smtp_from: '',
};

async function setting(key, fallback) {
  const row = await get('SELECT value FROM settings WHERE key = ?', key);
  if (row) return row.value;
  if (key in DEFAULT_SETTINGS) return DEFAULT_SETTINGS[key];
  return fallback === undefined ? '' : fallback;
}
async function setSetting(key, value) {
  await run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
}
async function allSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of await all('SELECT key, value FROM settings')) out[r.key] = r.value;
  return out;
}
async function paymentMethods() {
  try { return JSON.parse(await setting('payment_methods')); } catch { return []; }
}

async function audit(actor, action, target, meta) {
  await run(
    'INSERT INTO audit_log(actor_id, actor_name, action, target, meta) VALUES(?,?,?,?,?)',
    actor ? actor.id : null, actor ? actor.username : 'system', action, String(target || ''),
    typeof meta === 'string' ? meta : JSON.stringify(meta || {})
  );
}

module.exports = { db, all, get, run, tx, setting, setSetting, allSettings, paymentMethods, audit, remoteDatabase, STORAGE_DIR, SAFEPAY_SANDBOX, STRIPE_TEST_MODE };
