'use strict';
// Immutable v1 schema shared by fresh installs and legacy databases.
module.exports = `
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
