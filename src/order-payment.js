'use strict';
const { all, run, tx, paymentMethods, SAFEPAY_SANDBOX, STRIPE_TEST_MODE } = require('./db');

const SAFEPAY_METHOD = { id: 'safepay', label: 'Safepay Sandbox', icon: 'emerald' };
const STRIPE_METHOD = { id: 'stripe', label: 'Stripe Test', icon: 'emerald' };
const hostedMethods = [STRIPE_METHOD, SAFEPAY_METHOD];
const hostedMethod = (order) => hostedMethods.find((method) => method.label === order.method);

async function checkoutMethods() {
  if (STRIPE_TEST_MODE) return [STRIPE_METHOD];
  if (SAFEPAY_SANDBOX) return [SAFEPAY_METHOD];
  return (await paymentMethods()).filter((method) =>
    !hostedMethods.some((hosted) => hosted.id === method.id || hosted.label === method.label));
}

async function fulfillOrder(order, { adminId = null, adminNote = '', transactionRef = order.txn_ref } = {}) {
  return await tx(async () => {
    const result = await run(
      `UPDATE orders SET status = 'paid', verified_at = datetime('now'), verified_by = ?, admin_note = ?, txn_ref = ?
       WHERE id = ? AND status = ? AND status <> 'paid'`,
      adminId, adminNote, transactionRef, order.id, order.status
    );
    if (!result.changes) return null;

    const items = await all('SELECT * FROM order_items WHERE order_id = ?', order.id);
    if (!items.length) throw new Error('Cannot fulfill an order with no items.');
    for (const item of items) {
      await run(
        `INSERT INTO entitlements(user_id, script_id, order_id, source, granted_by, locked)
         VALUES(?,?,?,'purchase',?,0)
         ON CONFLICT(user_id, script_id) DO UPDATE SET locked = 0, order_id = excluded.order_id
         WHERE excluded.granted_by IS NOT NULL`,
        order.user_id, item.script_id, order.id, adminId
      );
    }
    return items;
  });
}

module.exports = { SAFEPAY_METHOD, STRIPE_METHOD, checkoutMethods, hostedMethod, fulfillOrder };
