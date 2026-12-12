'use strict';
module.exports = `CREATE TABLE custom_deliveries (
 id INTEGER PRIMARY KEY AUTOINCREMENT,order_id INTEGER NOT NULL REFERENCES custom_orders(order_id),
 version INTEGER NOT NULL, storage_key TEXT NOT NULL UNIQUE,uploaded_by INTEGER NOT NULL REFERENCES users(id),
 filename TEXT NOT NULL, bytes INTEGER NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
 revision_note TEXT, UNIQUE(order_id,version)
);
CREATE TABLE delivery_uploads (
 storage_key TEXT PRIMARY KEY,order_id INTEGER NOT NULL REFERENCES custom_orders(order_id),
 actor INTEGER NOT NULL REFERENCES users(id),expires BIGINT NOT NULL,bytes INTEGER NOT NULL,version INTEGER NOT NULL
);
CREATE INDEX uploads_expiry ON delivery_uploads(expires);`;
