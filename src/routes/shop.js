'use strict';
const express = require('express');
const { all, get, run, tx, audit, STRIPE_TEST_MODE } = require('../db');
const { hasFile, findFile, sendFile } = require('../files');
const { STRIPE_METHOD, checkoutMethods, hostedMethod } = require('../order-payment');
const { createPluginOrder, orderMetadata } = require('../orders');
const Stripe = require('../stripe');
const A = require('../auth');
const U = require('../util');

const router = express.Router();

// Price and pending-order membership come from the same database snapshot.
function cartRows(userId, full=false) {
  const fields=full?'s.*':'s.id,s.slug,s.title,s.icon,s.platform,s.version,s.price_cents,s.sale_cents,s.sale_ends,s.on_sale,s.file_name';
  return all(`WITH cart AS (
    SELECT ${fields},${U.shoppingFields} FROM cart_items ci JOIN scripts s ON s.id=ci.script_id
    WHERE ci.user_id=? AND s.active=1
  )
  SELECT cart.*,oi.price_cents AS saved_price,o.total_cents AS saved_total,
    (SELECT COUNT(*) FROM order_items WHERE order_id=o.id) AS saved_count
  FROM cart LEFT JOIN orders o ON o.ref=cart.pending_ref AND o.user_id=?
    LEFT JOIN order_items oi ON oi.order_id=o.id AND oi.script_id=cart.id
  ORDER BY cart.id`, ...U.shoppingArgs(userId),userId,userId);
}

function matchingOrder(items) {
  const first=items[0];
  if(!first?.pending_ref || first.saved_count!==items.length ||
      first.saved_total!==items.reduce((sum,item)=>sum+U.effectivePrice(item),0)) return null;
  return items.every(item=>item.pending_ref===first.pending_ref && !item.entitlement &&
    item.saved_price===U.effectivePrice(item)) ? first.pending_ref : null;
}

async function cartPayload(req) {
  const rows=await cartRows(req.user.id,req.query.compact!=='1');
  const items=req.query.compact==='1'
    ? rows.map(s=>({id:s.id,slug:s.slug,title:s.title,icon:s.icon,platform:s.platform,version:s.version,
        price_cents:s.price_cents,price_now:U.effectivePrice(s),on_sale:U.isOnSale(s),pending_ref:s.pending_ref}))
    : await U.scriptRows(rows);
  const subtotal = items.reduce((a, s) => a + s.price_cents, 0);
  const total = items.reduce((a, s) => a + s.price_now, 0);
  return { items, subtotal, total, savings: subtotal - total, count: items.length, resume_ref:matchingOrder(rows) };
}

router.get('/cart', A.requireAuth, U.asyncRoute(async (req, res) => res.json(await cartPayload(req))));

router.post('/cart', A.requireAuth, U.asyncRoute(async (req, res) => {
  const uid=req.user.id;
  const bySlug=!!req.body.slug;
  const s=await get(`SELECT s.id,s.price_cents,s.sale_cents,s.on_sale,s.sale_ends,${U.shoppingFields}
    FROM scripts s WHERE s.active=1 AND ${bySlug?'s.slug':'s.id'}=?`,
    ...U.shoppingArgs(uid),bySlug?U.clean(req.body.slug,80):Number(req.body.script_id)||0);
  if (!s) return res.status(404).json({ error: 'Plugin not found.' });
  if (s.owned) return res.status(400).json({error:'You already own this plugin - find it in your Library.'});
  if (s.entitlement) return res.status(403).json({error:'Access is restricted. Contact support privately.'});
  if (s.pending_ref) return res.status(409).json({error:'Resume your saved order.',pending_ref:s.pending_ref});
  if(!U.effectivePrice(s)) return res.status(409).json({error:'Free plugins require an account grant. Contact support.'});
  await run('INSERT INTO cart_items(user_id, script_id) VALUES(?,?) ON CONFLICT DO NOTHING',uid,s.id);
  res.json(await cartPayload(req));
}));

router.delete('/cart/:scriptId', A.requireAuth, U.asyncRoute(async (req, res) => {
  await run('DELETE FROM cart_items WHERE user_id = ? AND script_id = ?', req.user.id, Number(req.params.scriptId) || 0);
  res.json(await cartPayload(req));
}));

router.delete('/cart', A.requireAuth, U.asyncRoute(async (req, res) => {
  await run('DELETE FROM cart_items WHERE user_id = ?', req.user.id);
  res.json(await cartPayload(req));
}));

/* ---------- checkout: cart -> order with a payment reference ---------- */
router.post('/checkout', A.requireAuth, U.asyncRoute(async (req, res) => {
  const [method] = await checkoutMethods();
  if (!method) return res.status(503).json({error:'Automated checkout unavailable.'});
  if (req.body.method && req.body.method !== method.id) return res.status(400).json({error:'Unsupported provider.'});
  const key = req.body.key;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(key)) return res.status(400).json({error:'Checkout key required.'});
  const existing = () => get('SELECT * FROM orders WHERE user_id=? AND checkout_key=?', req.user.id, key);
  const previous = await existing();
  if (previous) return res.json({order:await orderPayload(previous),method});
  const items = await cartRows(req.user.id);
  if (!items.length) {
    const retry=await existing();
    if(retry) return res.json({order:await orderPayload(retry),method});
    return res.status(400).json({ error: 'Your cart is empty.' });
  }
  // A changed cart must be reviewed before the direct hosted redirect.
  const lines=req.body.lines;
  if(lines!==undefined && (!Array.isArray(lines) || lines.length!==items.length ||
      items.some((s,i)=>lines[i]?.id!==s.id || lines[i]?.price!==U.effectivePrice(s)))) {
    return res.status(409).json({error:'Your cart changed. Review the updated prices before paying.'});
  }
  const total = items.reduce((sum, item) => sum + U.effectivePrice(item), 0);
  if (items.some(item=>U.effectivePrice(item)<=0)) return res.status(400).json({error:'Free products require a separate grant.'});
  if (STRIPE_TEST_MODE) {
    if (!Stripe.testConfig()) return res.status(503).json({ error: 'Stripe Test is awaiting merchant configuration.' });
    if (!Number.isSafeInteger(total) || total < Stripe.minimumTotal || total > Stripe.maximumTotal || items.length > 100) {
      return res.status(400).json({ error: 'Stripe requires a total from $0.50 to $999,999.99 and at most 100 items.' });
    }
    const available = await Promise.all(items.map((item) => hasFile('scripts', item.file_name || `${item.slug}.zip`)));
    if (!available.every(Boolean)) {
      return res.status(409).json({ error: 'A file in your cart is unavailable. Remove the item or contact support.' });
    }
  }

  const ref = U.makeRef('BF');
  const order = await tx(async () => {
    const retry = await existing();
    if (retry) return retry;
    const current = await cartRows(req.user.id);
    const prices = new Map(items.map((item) => [item.id, U.effectivePrice(item)]));
    if (current.length !== items.length || current.some((item) => prices.get(item.id) !== U.effectivePrice(item) || items.find(line=>line.id===item.id)?.file_name!==item.file_name)) {
      return null;
    }
    if (current.some(item=>item.entitlement)) return null;
    const overlap=current.find(item=>item.pending_ref);
    if(overlap) {
      const resume=matchingOrder(current);
      if(!resume) return {conflict:overlap.pending_ref};
      return get("SELECT * FROM orders WHERE ref=? AND user_id=? AND status='awaiting_payment'",resume,req.user.id);
    }
    const saved = await createPluginOrder(ref, req.user.id, method,
      current.map(item => ({ id: item.id, title: item.title, price: prices.get(item.id) })));
    await run('UPDATE orders SET checkout_key=? WHERE id=?',key,saved.id);
    await run('DELETE FROM cart_items WHERE user_id = ? AND script_id IN (SELECT script_id FROM order_items WHERE order_id=?)', req.user.id,saved.id);
    await audit(req.user, 'order.created', saved.ref, { total: saved.total_cents });
    return saved;
  });

  if (!order) return res.status(409).json({ error: 'Your cart or prices changed. Refresh the cart and try again.' });
  if (order.conflict) return res.status(409).json({pending_ref:order.conflict,error:'Review the saved order or remove its plugins from this cart.'});
  res.json({ order: await orderPayload(order), method });
}));

async function orderPayload(o) {
  const items=await require('../orders').orderLines(o);
  const project=o.order_type==='custom'?await get('SELECT payment_deadline,state FROM custom_orders WHERE order_id=?',o.id):null;
  return {
    ...orderMetadata(o), project, ref: o.ref, status: o.status, total_cents: o.total_cents, method: o.method,
    txn_ref: o.txn_ref, note: o.note, admin_note: o.admin_note, hosted_provider: hostedMethod(o)?.id || null,
    created_at: o.created_at, claimed_at: o.claimed_at, verified_at: o.verified_at,
    has_proof: !!o.proof_file, items,
  };
}

router.get('/orders', A.requireAuth, U.asyncRoute(async (req, res) => {
  const rows = await all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC', req.user.id);
  const orders = await Promise.all(rows.map(orderPayload));
  res.json({ orders });
}));

router.get('/orders/:ref', A.requireAuth, U.asyncRoute(async (req, res) => {
  const o = await get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  const provider = hostedMethod(o);
  if (provider) {
    const order = await orderPayload(o);
    if (provider === STRIPE_METHOD && o.status === 'awaiting_payment') {
      order.payment_attempt = (await Stripe.latestAttempt(o.id))?.state || null;
    }
    return res.json({ order, method: provider });
  }
  res.json({order:await orderPayload(o),method:null});
}));

router.post('/orders/:ref/cancel', A.requireAuth, U.asyncRoute(async (req,res) => {
  const cancelled = await tx(() => get(`UPDATE orders SET status='cancelled',payment_status='cancelled',fulfillment_status='cancelled'
    WHERE user_id=? AND ref=? AND payment_provider='stripe' AND order_type='plugin' AND status='awaiting_payment'
    AND NOT EXISTS (SELECT 1 FROM stripe_checkout_attempts a WHERE a.order_id=orders.id AND a.state NOT IN ('expired','failed'))
    RETURNING ref`,req.user.id,req.params.ref));
  if (!cancelled) return res.status(409).json({error:'Only unopened or expired plugin orders can be cancelled.'});
  await audit(req.user,'order.cancelled',cancelled.ref);
  res.json({ok:true});
}));

router.post('/orders/:ref/stripe-checkout', A.requireAuth, U.asyncRoute(async (req, res) => {
  if (!STRIPE_TEST_MODE) return res.sendStatus(404);
  const order = await get('SELECT * FROM orders WHERE ref = ? AND user_id = ?', req.params.ref, req.user.id);
  if (!order || order.payment_environment!=='test' || hostedMethod(order) !== STRIPE_METHOD) return res.sendStatus(404);
  res.set('Cache-Control', 'no-store');
  if (order.status !== 'awaiting_payment') return res.json({ order: await orderPayload(order) });
  if (order.order_type==='custom' && req.body?.confirmOnly!==true) {
    const job=await get('SELECT payment_deadline FROM custom_orders WHERE order_id=?',order.id);
    if (!job || job.payment_deadline<=Date.now()) return res.status(409).json({error:'Payment window closed. Contact support.'});
  }
  const config = Stripe.testConfig();
  if (!config) return res.status(503).json({ error: 'Stripe Test is awaiting merchant configuration.' });
  try {
    const checkout = req.body?.confirmOnly === true
      ? await Stripe.confirmCheckout(config, order)
      : await Stripe.openCheckout(config, order);
    const current = await get('SELECT * FROM orders WHERE id = ?', order.id);
    res.json(current.status === 'awaiting_payment' ? checkout : { order: await orderPayload(current) });
  } catch (error) {
    const diagnostic = {
      type: error.type || error.name,
      code: error.code,
      parameter: error.param,
      status: error.statusCode,
      requestId: error.requestId,
    };
    console.error('[stripe checkout]', diagnostic);
    await audit(null, 'order.stripe_checkout_failed', order.ref, diagnostic).catch(() => {
      console.error('[stripe checkout] Could not save the failure to the order audit log.');
    });
    if (['window_closed','order_closed'].includes(error.code)) return res.status(409).json({error:error.message});
    if (['StripeAuthenticationError', 'StripePermissionError'].includes(error.type)) {
      return res.status(503).json({ error: 'The Stripe Test key is invalid or lacks checkout permissions.' });
    }
    if (error.type === 'StripeIdempotencyError' || error.type === 'StripeRateLimitError') {
      return res.status(503).set('Retry-After', '2').json({ error: 'Stripe is still opening checkout. Try again in a moment.' });
    }
    if (error.code === 'amount_too_small') {
      return res.status(422).json({ error: 'This order is below the minimum payment amount for Stripe. Start a new order with a higher total.' });
    }
    res.status(502).json({ error: 'Stripe could not open checkout. Your order is saved. Try again shortly.' });
  }
}));

router.post('/payments/stripe/webhook', U.asyncRoute(async (req, res) => {
  if (!STRIPE_TEST_MODE) return res.sendStatus(404);
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(503);
  const event = Stripe.parseEvent(req.body, req.get('stripe-signature'), secret);
  if (!event) return res.sendStatus(400);
  const result = await require('../settlement').record(event);
  res.sendStatus(result === 'retry' ? 503 : 204);
}));

/* ---------- library + gated downloads ---------- */
router.get('/library', A.requireAuth, U.asyncRoute(async (req, res) => {
  const rows = (await Promise.all((await all(
    `SELECT s.*, e.locked, e.granted_at, e.source FROM entitlements e
     JOIN scripts s ON s.id = e.script_id WHERE e.user_id = ? ORDER BY e.granted_at DESC`,
    req.user.id
  )).map(async (s) => ({
    ...await U.scriptRow(s),
    locked: !!s.locked || !await U.ownsScript(req.user.id, s.id),
    granted_at: s.granted_at,
    source: s.source,
    reviewed: !!await get('SELECT 1 FROM reviews WHERE user_id = ? AND script_id = ?', req.user.id, s.id),
  }))));
  res.json({ items: rows });
}));

router.get('/download/:slug', A.requireAuth, U.asyncRoute(async (req, res) => {
  const s = await get('SELECT * FROM scripts WHERE slug = ?', req.params.slug);
  if (!s) return res.status(404).json({ error: 'Plugin not found.' });
  const ent = await get('SELECT * FROM entitlements WHERE user_id = ? AND script_id = ?', req.user.id, s.id);
  if (ent?.locked) return res.status(403).json({ error: 'An admin has locked this plugin for your account.' });
  if (!ent || !await require('../settlement').accessible(ent)) return res.status(403).json({ error: 'You do not own this plugin.' });

  const key = s.file_name || `${s.slug}.zip`;
  const file = await findFile('scripts', key);
  if (!file) return res.status(404).json({ error: 'The file is not on the server yet. Contact support.' });

  await run('UPDATE scripts SET downloads = downloads + 1 WHERE id = ?', s.id);
  await audit(req.user, 'download', s.slug, {});
  await sendFile(res, file, key);
}));

module.exports = router;
