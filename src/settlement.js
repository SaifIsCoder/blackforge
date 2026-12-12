'use strict';
const { tx, get, run, audit } = require('./db');
const N = require('./notify');

async function notify(order, subject) {
  const link = '/order.html?ref=' + encodeURIComponent(order.ref);
  await N.notifyUser(order.user_id,'order',subject,order.ref,link);
  const user = await get('SELECT email FROM users WHERE id=?',order.user_id);
  await N.sendEmail(user.email,subject,subject + '. Open your account to view order ' + order.ref);
}

// A grant or another valid purchase survives a reversal. Never change an administrative lock.
const validEntitlement = `e.locked=0 AND (e.source='grant' OR
  (e.source='purchase' AND e.order_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM orders o JOIN order_items i ON i.order_id=o.id
    WHERE o.user_id=e.user_id AND i.script_id=e.script_id AND o.status='paid' AND o.adjustment IN ('none','partial'))))`;

async function accessible(ent) {
  return !!await get(`SELECT 1 FROM entitlements e WHERE e.id=? AND e.user_id=? AND e.script_id=? AND ${validEntitlement}`,
    ent.id,ent.user_id,ent.script_id);
}

async function adjust(event, obj, order) {
  if (obj.currency !== 'usd' || !Number.isSafeInteger(obj.amount) || obj.amount <= 0 || obj.amount > order.total_cents) return 'mismatch';
  let state = order.adjustment;
  let amount = order.refunded_cents;
  if (event.type.startsWith('charge.dispute.') && obj.object!=='dispute') return 'mismatch';
  if (event.type==='charge.refunded' && obj.object!=='charge') return 'mismatch';
  const refund = event.type === 'charge.refunded';
  if (refund) {
    if (obj.amount !== order.total_cents || !Number.isSafeInteger(obj.amount_refunded)
        || obj.amount_refunded < 1 || obj.amount_refunded > obj.amount) return 'mismatch';
    amount = Math.max(amount,obj.amount_refunded);
  } else {
    if (!/^dp_\w+$/.test(obj.id)) return 'mismatch';
    const closed=await get(`SELECT 1 FROM payment_events WHERE intent=? AND dispute_id=?
      AND kind='charge.dispute.closed' AND outcome='applied'`,order.txn_ref,obj.id);
    if (closed) return 'stale';
    if (event.type==='charge.dispute.created') {
      if (state!=='lost') state='disputed';
    } else if (obj.status==='lost') state='lost';
    else if (obj.status==='won') {
      const other=await get(`SELECT 1 FROM payment_events d WHERE d.intent=? AND d.dispute_id<>?
        AND d.kind='charge.dispute.created' AND d.outcome='applied'
        AND NOT EXISTS (SELECT 1 FROM payment_events c WHERE c.intent=d.intent AND c.dispute_id=d.dispute_id
          AND c.kind='charge.dispute.closed' AND c.outcome='applied')`,order.txn_ref,obj.id);
      if(state!=='lost') state=other?'disputed':'none';
    } else return 'mismatch';
  }
  if (amount === order.total_cents) state = 'refunded';
  else if (amount && state === 'none') state = 'partial';
  if (state !== order.adjustment || amount !== order.refunded_cents) {
    await run('UPDATE orders SET adjustment=?,refunded_cents=? WHERE id=?',state,amount,order.id);
    await audit(null,'payment.adjustment',order.ref,{state,amount});
    await notify(order,state === 'none' ? 'Dispute resolved' : 'Payment update: ' + state);
  }
  return 'applied';
}

async function record(event) {
  const obj = event.data?.object;
  if (!obj || typeof obj.id!=='string' || typeof event.type!=='string' || event.livemode !== false || obj.livemode !== false || !/^evt_\w+$/.test(event.id)) return 'ignored';
  const intent = typeof obj.payment_intent === 'string' ? obj.payment_intent : null;
  const adjustment = ['charge.refunded','charge.dispute.created','charge.dispute.closed'].includes(event.type);
  if (adjustment && (!intent || !/^pi_\w+$/.test(intent))) return 'ignored';
  return tx(async () => {
    const inserted = await run(`INSERT INTO payment_events(event_id,kind,intent,dispute_id,outcome) VALUES(?,?,?,?,'retry')
      ON CONFLICT DO NOTHING`,event.id,event.type,intent,obj.object==='dispute'?obj.id||null:null);
    if (!inserted.changes && !(await get("SELECT 1 FROM payment_events WHERE event_id=? AND outcome='retry'",event.id))) return 'duplicate';
    const order = adjustment
      ? await get("SELECT * FROM orders WHERE txn_ref=? AND status='paid' AND payment_provider='stripe' AND payment_environment='test'",intent)
      : await get('SELECT o.* FROM orders o JOIN stripe_checkout_attempts a ON o.id=a.order_id WHERE a.session_id=?',obj.id);
    let outcome = 'retry';
    if (!adjustment && !event.type.startsWith('checkout.session.')) outcome = 'ignored';
    else if (order) {
      if (adjustment) outcome = await adjust(event,obj,order);
      else if (obj.payment_status==='paid' && (!intent || !/^pi_\w+$/.test(intent))) outcome='mismatch';
      else if (order.status==='cancelled' && obj.payment_status==='paid') outcome='late_payment';
      else if (order.status==='paid' && obj.payment_status==='paid' && order.txn_ref!==intent) outcome='duplicate_charge';
      else if (obj.payment_status==='paid' && await get("SELECT 1 FROM orders WHERE id<>? AND txn_ref=? AND payment_provider='stripe' AND status='paid'",order.id,intent)) outcome='mismatch';
      else outcome = await require('./stripe').applyEvent(event) ? 'applied' : 'mismatch';
    }
    // Persist only settlement fields. A reversal can reach us before Checkout binds the intent.
    const evidence=adjustment && outcome==='retry'?JSON.stringify({
      id:obj.id,object:obj.object,amount:obj.amount,currency:obj.currency,status:obj.status,amount_refunded:obj.amount_refunded
    }):null;
    await run('UPDATE payment_events SET outcome=?,order_id=?,adjustment_data=? WHERE event_id=?',outcome,order?.id || null,evidence,event.id);
    if (!['applied','ignored'].includes(outcome)) await audit(null,'payment.'+outcome,event.id);
    return outcome;
  });
}

async function applyPending(order) {
  const pending=await require('./db').all(`SELECT * FROM payment_events WHERE intent=? AND outcome='retry'
    AND adjustment_data IS NOT NULL ORDER BY received_at,event_id`,order.txn_ref);
  for(const row of pending){
    const current=await get('SELECT * FROM orders WHERE id=?',order.id);
    const outcome=await adjust({type:row.kind},JSON.parse(row.adjustment_data),current);
    await run('UPDATE payment_events SET outcome=?,order_id=?,adjustment_data=NULL WHERE event_id=?',outcome,order.id,row.event_id);
  }
}

module.exports = { record, notify, validEntitlement, accessible, applyPending };
