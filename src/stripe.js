'use strict';
const Stripe = require('stripe');
const { get, run, tx, audit } = require('./db');
const { fulfillOrder } = require('./order-payment');

const currency = 'usd';
const minimumTotal = 50;
const maximumTotal = 99999999;
const lifetime = 2 * 60 * 60;
const retryableStates = ['expired', 'failed'];
const events = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
]);

function checkoutError(code, message) {
  return Object.assign(new Error(message), { code });
}

function testConfig() {
  const secret = process.env.STRIPE_SECRET_KEY || '';
  const signingSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
  const origin = URL.parse(process.env.STRIPE_RETURN_ORIGIN || '');
  if (!/^(sk|rk)_test_\w+$/.test(secret) || !/^whsec_\w+$/.test(signingSecret) || !origin) return null;
  const local = !process.env.VERCEL && origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname);
  if ((!local && origin.protocol !== 'https:') || origin.username || origin.password
      || origin.pathname !== '/' || origin.search || origin.hash) return null;
  return { secret, signingSecret, origin: origin.origin };
}

function client(config) {
  return new Stripe(config.secret, { timeout: 8000, maxNetworkRetries: 1 });
}

function latestAttempt(orderId) {
  return get('SELECT * FROM stripe_checkout_attempts WHERE order_id = ? ORDER BY attempt DESC LIMIT 1', orderId);
}

async function changeState(attempt, state) {
  await tx(async () => {
    await run(
      "UPDATE stripe_checkout_attempts SET state = ? WHERE order_id = ? AND attempt = ? AND state IN ('creating', 'open', 'pending')",
      state, attempt.order_id, attempt.attempt
    );
    await syncAttempt(attempt.order_id);
  });
}

// Only the latest attempt controls the pending order. Late failures cannot undo a payment.
async function syncAttempt(orderId) {
  await run(`UPDATE orders SET payment_status = (
      SELECT CASE state WHEN 'pending' THEN 'processing' WHEN 'expired' THEN 'expired'
        WHEN 'failed' THEN 'failed' ELSE 'pending' END
      FROM stripe_checkout_attempts WHERE order_id=? ORDER BY attempt DESC LIMIT 1
    ) WHERE id=? AND payment_provider='stripe' AND status='awaiting_payment'`, orderId, orderId);
}

function matchesOrder(session, order) {
  return order.payment_environment === 'test' && order.currency === 'USD' && order.payment_provider === 'stripe'
    && session.object === 'checkout.session' && session.livemode === false && session.mode === 'payment'
    && session.client_reference_id === order.ref && session.currency === currency
    && session.amount_total === order.total_cents;
}

async function createSession(stripe, config, order, attempt) {
  const items = await require('./orders').orderLines(order);
  if (!items.length || items.reduce((sum, item) => sum + item.price_cents, 0) !== order.total_cents) {
    throw checkoutError('order_total_mismatch', 'Stripe order items no longer match the checkout total.');
  }
  const orderUrl = new URL('/order.html', config.origin);
  orderUrl.searchParams.set('ref', order.ref);
  const cancelUrl = orderUrl.href;
  orderUrl.searchParams.set('payment', 'returned');
  // Version the key with the request format. Bound sessions are retrieved by ID.
  const idempotencyKey = `blackforge-checkout-v3-${order.ref}-${attempt.attempt}`;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    allowed_payment_method_types: ['card'],
    client_reference_id: order.ref,
    expires_at: attempt.expires_at,
    success_url: orderUrl.href,
    cancel_url: cancelUrl,
    line_items: items.map((item) => ({
      quantity: 1,
      price_data: { currency, unit_amount: item.price_cents, product_data: { name: item.title } },
    })),
  }, { idempotencyKey });
  if (!matchesOrder(session, order) || !/^cs_test_\w+$/.test(session.id)) {
    throw checkoutError('session_order_mismatch', 'Stripe returned an unexpected Checkout Session.');
  }
  const binding = await run(
    "UPDATE stripe_checkout_attempts SET session_id = ?, state = 'open' WHERE order_id = ? AND attempt = ? AND state = 'creating'",
    session.id, order.id, attempt.attempt
  );
  if (!binding.changes) {
    const saved = await latestAttempt(order.id);
    if (saved?.session_id !== session.id) {
      throw checkoutError('session_binding_changed', 'Stripe checkout changed before it was opened.');
    }
  }
  return session;
}

async function fulfillPaidSession(session, order) {
  if (session.status !== 'complete' || session.payment_status !== 'paid') return;
  if (order.status === 'awaiting_payment') {
    const reference = session.payment_intent;
    if (typeof reference !== 'string' || !/^pi_\w+$/.test(reference)) throw checkoutError('missing_intent','Payment reference required.');
    const items = await fulfillOrder(order, { provider: 'stripe', transactionRef: reference });
    if (items) await audit(null, 'order.stripe_paid', order.ref, { items: items.length });
  }
  await run("UPDATE stripe_checkout_attempts SET state = 'paid' WHERE session_id = ?", session.id);
}

async function retrieveCheckout(stripe, order, attempt) {
  const session = await stripe.checkout.sessions.retrieve(attempt.session_id);
  if (!matchesOrder(session, order) || session.id !== attempt.session_id) {
    throw checkoutError('session_order_mismatch', 'Stripe returned an unexpected Checkout Session.');
  }
  await tx(async () => {
    const current = await get('SELECT * FROM orders WHERE id=?',order.id);
    if(current.status==='cancelled' || (current.status==='paid' && current.txn_ref!==session.payment_intent)) {
      throw checkoutError('order_closed','Checkout binding has changed.');
    }
    await fulfillPaidSession(session,current);
    if (session.status==='complete' && session.payment_status==='unpaid') await changeState(attempt,'pending');
  });
  return session;
}

async function confirmCheckout(config, order) {
  const attempt = await latestAttempt(order.id);
  if (!attempt?.session_id || retryableStates.includes(attempt.state)) return { pending: false };
  const session = await retrieveCheckout(client(config), order, attempt);
  if (session.status === 'expired') await changeState(attempt, 'expired');
  return { pending: session.status === 'complete' };
}

async function openCheckout(config, order) {
  const stripe = client(config);
  const now = Math.floor(Date.now() / 1000);
  let attempt = await latestAttempt(order.id);
  if (attempt?.state === 'creating' && !attempt.session_id && attempt.expires_at <= now + 1800) {
    // A session URL is handed out only after the ID is stored. Keep any recorded session resumable.
    await changeState(attempt, 'expired');
    attempt = await latestAttempt(order.id);
  }
  if (attempt?.session_id && !retryableStates.includes(attempt.state)) {
    const existing = await retrieveCheckout(stripe, order, attempt);
    if (existing.status !== 'expired') return checkoutResult(existing);
    await changeState(attempt, 'expired');
    attempt = await latestAttempt(order.id);
  }
  if (!attempt || retryableStates.includes(attempt.state)) {
    await tx(async () => {
      const current = await get("SELECT status FROM orders WHERE id=?",order.id);
      let expires = now + lifetime;
      if (order.order_type==='custom') {
        const job=await get('SELECT payment_deadline FROM custom_orders WHERE order_id=?',order.id);
        expires=Math.min(expires,Math.floor(job.payment_deadline/1000));
        if (expires<=now+1810) throw checkoutError('window_closed','Too little time remains to start a new session.');
      }
      if (current.status !== 'awaiting_payment') throw checkoutError('order_closed','Order has closed.');
      await run(
        'INSERT INTO stripe_checkout_attempts(order_id, attempt, expires_at) VALUES(?,?,?) ON CONFLICT DO NOTHING',
        order.id, (attempt?.attempt || 0) + 1, expires
      );
      await syncAttempt(order.id);
    });
    attempt = await latestAttempt(order.id);
  }
  if (attempt.state === 'paid' || attempt.state === 'pending') return { pending: true };
  const session = attempt.session_id
    ? await retrieveCheckout(stripe, order, attempt)
    : await createSession(stripe, config, order, attempt);
  return checkoutResult(session);
}

function checkoutResult(session) {
  if (session.status !== 'open') return { pending: true };
  const url = URL.parse(session.url || '');
  if (!url || url.origin !== 'https://checkout.stripe.com' || url.username || url.password) {
    throw checkoutError('unexpected_checkout_url', 'Stripe did not return a hosted checkout URL.');
  }
  return { url: url.href };
}

function parseEvent(rawBody, signature, secret) {
  if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string') return null;
  try {
    return Stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    return null;
  }
}

async function applyEvent(event) {
  if (event.livemode !== false || !events.has(event.type)) return false;
  const session = event.data.object;
  if (typeof session.id !== 'string' || !session.id.startsWith('cs_test_')) return false;
  const order = await get(
    `SELECT o.*, a.order_id, a.attempt FROM orders o JOIN stripe_checkout_attempts a ON a.order_id = o.id
     WHERE a.session_id = ? AND o.payment_provider = 'stripe' AND o.payment_environment = 'test'`,
    session.id
  );
  if (!order) return false;
  if (!matchesOrder(session, order)) return false;
  if (session.payment_status === 'paid' && session.status === 'complete'
      && ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    await fulfillPaidSession(session, order);
  } else if (event.type === 'checkout.session.expired' && session.status === 'expired' && session.payment_status === 'unpaid') {
    await changeState(order, 'expired');
  } else if (event.type === 'checkout.session.async_payment_failed' && session.payment_status === 'unpaid') {
    await changeState(order, 'failed');
  } else if (event.type === 'checkout.session.completed' && session.status === 'complete' && session.payment_status === 'unpaid') {
    await changeState(order, 'pending');
  } else return false;
  return true;
}

module.exports = { testConfig, openCheckout, confirmCheckout, parseEvent, applyEvent, latestAttempt, minimumTotal, maximumTotal };
