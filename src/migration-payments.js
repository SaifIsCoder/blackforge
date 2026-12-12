'use strict';
module.exports = `
ALTER TABLE orders ADD COLUMN checkout_key TEXT;
CREATE UNIQUE INDEX order_retry ON orders(user_id,checkout_key);
ALTER TABLE orders ADD COLUMN adjustment TEXT NOT NULL DEFAULT 'none';
ALTER TABLE orders ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0;
CREATE TABLE payment_events (
  event_id TEXT PRIMARY KEY, kind TEXT NOT NULL, intent TEXT, order_id INTEGER REFERENCES orders(id),
  outcome TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX event_intent ON payment_events(intent);
CREATE UNIQUE INDEX stripe_intent ON orders(txn_ref) WHERE payment_provider='stripe' AND status='paid' AND txn_ref<>'';
`;
