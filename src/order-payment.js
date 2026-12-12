'use strict';
const { get, tx, STRIPE_TEST_MODE } = require('./db');

const { fulfillPlugins } = require('./fulfillment');
const { environment } = require('./environment');
const SAFEPAY_METHOD = { id: 'safepay', provider: 'safepay', currency: 'PKR', label: 'Safepay Sandbox', icon: 'emerald' };
const STRIPE_METHOD = { id: 'stripe', provider: 'stripe', currency: 'USD', label: 'Stripe Test', icon: 'emerald' };
const hostedMethods = [STRIPE_METHOD, SAFEPAY_METHOD];
const hostedMethod = (order) => hostedMethods.find((method) => method.id === order.payment_provider);

async function checkoutMethods() {
  return STRIPE_TEST_MODE && require('./stripe').testConfig() ? [STRIPE_METHOD] : [];
}

async function fulfillOrder(order, { transactionRef, provider }) {
  if (environment !== 'test' || !STRIPE_TEST_MODE || provider !== 'stripe' || hostedMethod(order) !== STRIPE_METHOD
      || order.currency !== 'USD' || !transactionRef) return null;
  return tx(async () => {
    const paid = await get(
      `UPDATE orders SET status = 'paid', payment_status = 'paid', verified_at = datetime('now'),
       verified_by = ?, admin_note = ?, txn_ref = ?
       WHERE id = ? AND payment_provider = ? AND payment_environment = ? AND order_type IN ('plugin','custom')
       AND status = ? AND fulfillment_status = 'pending'
       AND payment_status IN ('pending','processing','expired','failed')
       AND total_cents = ? RETURNING *`,
      null, '', transactionRef, order.id, provider, environment, 'awaiting_payment', order.total_cents
    );
    if (!paid) return null;
    const items = paid.order_type==='custom' ? await require('./offers').activate(paid) : await fulfillPlugins(paid);
    await require('./settlement').applyPending(paid);
    await require('./settlement').notify(paid, 'Payment confirmed');
    return items;
  });
}

module.exports = { SAFEPAY_METHOD, STRIPE_METHOD, checkoutMethods, hostedMethod, fulfillOrder };
