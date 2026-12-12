'use strict';
const { all, run } = require('./db');

// The caller owns the payment transaction. Only the explicit unlock operation may clear a lock.
async function fulfillPlugins(order) {
  const items = await all('SELECT * FROM order_items WHERE order_id = ?', order.id);
  if (!items.length || items.reduce((sum, item) => sum + item.price_cents, 0) !== order.total_cents) {
    throw new Error('Order items do not match payment.');
  }
  for (const item of items) {
    await run(`INSERT INTO entitlements(user_id, script_id, order_id, source, granted_by, locked)
      VALUES(?,?,?,'purchase',?,0) ON CONFLICT(user_id, script_id) DO NOTHING`,
      order.user_id, item.script_id, order.id, order.verified_by);
  }
  await run(`DELETE FROM cart_items WHERE user_id=? AND script_id IN
    (SELECT script_id FROM order_items WHERE order_id=?)`,order.user_id,order.id);
  await run(`UPDATE orders SET fulfillment_status = CASE WHEN EXISTS (
    SELECT 1 FROM order_items i JOIN entitlements e ON i.script_id=e.script_id
    WHERE i.order_id=? AND e.user_id=? AND e.locked=1) THEN 'restricted' ELSE 'fulfilled' END
    WHERE id=?`, order.id, order.user_id, order.id);
  return items;
}

module.exports = { fulfillPlugins };
