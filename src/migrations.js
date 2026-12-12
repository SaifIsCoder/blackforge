'use strict';
const { createHash } = require('node:crypto');
const baseline = require('./baseline');

// Keep applied SQL immutable. Append new versions instead of editing old ones.
const orders = `
ALTER TABLE orders ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'manual'
  CHECK (payment_provider IN ('manual','stripe','safepay'));
ALTER TABLE orders ADD COLUMN payment_environment TEXT NOT NULL DEFAULT 'legacy'
  CHECK (payment_environment IN ('legacy','development','test','production'));
ALTER TABLE orders ADD COLUMN currency TEXT CHECK (length(currency)=3 AND currency=upper(currency));
ALTER TABLE orders ADD COLUMN order_type TEXT NOT NULL DEFAULT 'plugin' CHECK (order_type IN ('plugin','custom'));
ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (payment_status IN ('pending','processing','paid','failed','expired','cancelled','unknown'));
ALTER TABLE orders ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (fulfillment_status IN ('pending','fulfilled','restricted','cancelled','unknown'));

CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
UPDATE orders SET payment_provider = CASE
  WHEN EXISTS (SELECT 1 FROM stripe_checkout_attempts a WHERE a.order_id=orders.id) THEN 'stripe'
  WHEN EXISTS (SELECT 1 FROM safepay_payments p WHERE p.order_id=orders.id) THEN 'safepay'
  WHEN method='Stripe Test' THEN 'stripe' WHEN method='Safepay Sandbox' THEN 'safepay'
  ELSE 'manual' END,
  payment_status = CASE status WHEN 'paid' THEN 'paid' WHEN 'awaiting_payment' THEN 'pending'
    WHEN 'awaiting_verification' THEN 'processing' WHEN 'rejected' THEN 'failed'
    WHEN 'cancelled' THEN 'cancelled' ELSE 'unknown' END,
  fulfillment_status = CASE WHEN status='cancelled' THEN 'cancelled'
    WHEN status='paid' AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=orders.id) THEN 'unknown'
    WHEN status='paid' AND EXISTS (SELECT 1 FROM order_items i JOIN entitlements e ON i.script_id=e.script_id
      WHERE i.order_id=orders.id AND e.user_id=orders.user_id AND e.locked=1) THEN 'restricted'
    WHEN status='paid' THEN 'fulfilled'
    WHEN status IN ('awaiting_payment','awaiting_verification','rejected') THEN 'pending' ELSE 'unknown' END;
UPDATE orders SET payment_environment='test', currency=CASE payment_provider WHEN 'stripe' THEN 'USD' ELSE 'PKR' END
 WHERE payment_provider <> 'manual';
CREATE INDEX IF NOT EXISTS idx_items_script ON order_items(script_id);
`;

const protectedProduct = `EXISTS (SELECT 1 FROM order_items WHERE script_id=OLD.id)
 OR EXISTS (SELECT 1 FROM entitlements WHERE script_id=OLD.id)
 OR EXISTS (SELECT 1 FROM reviews WHERE script_id=OLD.id)`;
const changed = ['currency','payment_provider','payment_environment','order_type'].map(
  key => `OLD.${key} IS DISTINCT FROM NEW.${key}`).join(' OR ');

function makeGuard(postgres, name, action, condition) {
    if (!postgres) return `CREATE TRIGGER ${name} BEFORE ${action} FOR EACH ROW WHEN ${condition}
      BEGIN SELECT RAISE(ABORT, '${name}'); END;`;
    return `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF ${condition} THEN RAISE EXCEPTION '${name}'; END IF; RETURN ${action.startsWith('DELETE') ? 'OLD' : 'NEW'}; END; $$;
      CREATE TRIGGER ${name} BEFORE ${action} FOR EACH ROW EXECUTE FUNCTION ${name}();`;
  }

function history(postgres) {
  const guard = makeGuard.bind(null, postgres);
  return [
    'ALTER TABLE payment_events ADD COLUMN dispute_id TEXT;',
    guard('freeze_order_amount','UPDATE ON orders',
      'OLD.total_cents<>NEW.total_cents OR OLD.ref<>NEW.ref OR OLD.user_id<>NEW.user_id'),
    guard('freeze_paid_order','UPDATE ON orders',
      "OLD.status='paid' AND (NEW.status<>'paid' OR NEW.payment_status<>'paid' OR OLD.txn_ref<>NEW.txn_ref)"),
    guard('freeze_order_line','UPDATE ON order_items','TRUE'),
    guard('retain_order_line','DELETE ON order_items','TRUE'),
    guard('retain_empty_order','DELETE ON orders','NOT EXISTS (SELECT 1 FROM order_items WHERE order_id=OLD.id)'),
    guard('retain_request','DELETE ON custom_requests','TRUE'),
    guard('retain_delivery','DELETE ON custom_deliveries','TRUE'),
    guard('freeze_delivery','UPDATE ON custom_deliveries',
      ['order_id','version','storage_key','uploaded_by','filename','bytes','note','created_at']
        .map(key=>'OLD.'+key+'<>NEW.'+key).join(' OR ')),
    'CREATE INDEX event_dispute ON payment_events(intent,dispute_id,kind,outcome);',
  ].join('\n');
}

function guards(postgres, environment) {
  if (!['test','development','production'].includes(environment)) throw new Error('Invalid migration environment.');
  const guard = makeGuard.bind(null, postgres);
  return [
    guard('require_order_snapshot', 'INSERT ON orders', `NEW.payment_environment <> '${environment}'
      OR NEW.currency IS NULL OR NEW.total_cents < 0
      OR (NEW.payment_provider <> 'manual' AND NEW.payment_environment <> 'test')
      OR (NEW.payment_provider='stripe' AND NEW.currency <> 'USD')
      OR (NEW.payment_provider='safepay' AND NEW.currency <> 'PKR')`),
    guard('protect_product_history', 'DELETE ON scripts', protectedProduct),
    guard('protect_order_history', 'DELETE ON orders', 'EXISTS (SELECT 1 FROM order_items WHERE order_id=OLD.id)'),
    guard('protect_order_snapshot', 'UPDATE ON orders', changed),
    guard('protect_buyer_history', 'DELETE ON users', 'EXISTS (SELECT 1 FROM orders WHERE user_id=OLD.id)'),
  ].join('\n');
}

async function migrate(db, postgres, environment) {
  const versions = [baseline, orders, guards(postgres, environment), require('./migration-payments'), require('./migration-media'), require('./migration-requests'), require('./migration-messages'), require('./migration-offers')(postgres), require('./migration-delivery'), require('./migration-reversals'), history(postgres)];
  const tx = await db.transaction(postgres ? 'migration' : 'write');
  const query = (sql, ...args) => tx.execute({ sql, args });
  try {
    await tx.executeMultiple(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, environment TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
    const { rows } = await query('SELECT * FROM schema_migrations ORDER BY version');
    if (rows.length > versions.length) throw new Error('Database is newer than this application.');
    for (const [i, sql] of versions.entries()) {
      const checksum = createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
      if (rows[i]) {
        if (rows[i].version !== i + 1 || rows[i].checksum !== checksum || rows[i].environment !== environment) {
          throw new Error('Migration history or environment mismatch at version ' + (i + 1));
        }
        continue;
      }
      await tx.executeMultiple(sql);
      await query('INSERT INTO schema_migrations(version,checksum,environment) VALUES(?,?,?)', i + 1, checksum, environment);
    }
    if (environment === 'production' && (await query(
      "SELECT 1 FROM orders WHERE payment_environment NOT IN ('production','legacy') LIMIT 1"
    )).rows.length) throw new Error('Test orders detected. Reconcile this database before production use.');
    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  } finally {
    tx.close();
  }
}

module.exports = { migrate };
