'use strict';
// Local SDK boundary test. No calls to Stripe. Signed HTTP callbacks are tested separately.
const {mock}=require('node:test');
const assert=require('node:assert/strict');
const {get,run}=require('../src/db');
const {CUSTOMER_COOKIE}=require('../src/auth');

module.exports=async function sessionCases(base,order){
  if(process.env.NODE_ENV!=='test')throw new Error('Test only');
  const SDK=require('stripe');
  const proto=Object.getPrototypeOf(new SDK('sk_test_fixture').checkout.sessions);
  const keys=[];
  let current;
  const create=mock.method(proto,'create',async(params,opts)=>{
    keys.push(opts.idempotencyKey);
    assert.equal(params.line_items[0].price_data.unit_amount,order.total_cents);
    assert.equal(params.client_reference_id,order.ref);
    assert.ok(await get("SELECT 1 FROM stripe_checkout_attempts WHERE order_id=? AND state='creating'",order.id));
    if(keys.length===1)throw new Error('Ambiguous response');
    current={id:'cs_test_retry'+keys.length,mode:'payment',object:'checkout.session',livemode:false,
      client_reference_id:order.ref,amount_total:order.total_cents,currency:'usd',status:'open',payment_status:'unpaid',
      url:'https://checkout.stripe.com/test'};
    return current;
  });
  const retrieve=mock.method(proto,'retrieve',async id=>{
    assert.equal(id,current.id);
    return current;
  });
  const post=(confirmOnly=false)=>fetch(base+'/api/orders/'+order.ref+'/stripe-checkout',{
    method:'POST',headers:{'Content-Type':'application/json',cookie:CUSTOMER_COOKIE+'=buyer'},
    body:JSON.stringify({confirmOnly,amount:1})});
  try{
    assert.equal((await post()).status,502);
    assert.equal((await (await post()).json()).url,current.url);
    assert.equal(keys[0],keys[1]);
    assert.equal((await (await post()).json()).url,current.url);
    assert.equal(keys.length,2);
    current.status='expired';
    assert.equal((await (await post()).json()).url,current.url);
    assert.notEqual(keys[2],keys[1]);
    current.status='complete';
    current.payment_status='paid';
    current.payment_intent='pi_confirmed';
    current.amount_total=1;
    assert.equal((await post(true)).status,502);
    current.amount_total=order.total_cents;
    assert.equal((await (await post(true)).json()).order.payment_status,'paid');
    assert.equal((await (await post(true)).json()).order.payment_status,'paid');
    assert.equal((await get('SELECT COUNT(*) AS n FROM entitlements WHERE order_id=?',order.id)).n,1);
    console.log('PASS local Stripe SDK simulation, ambiguous retry, session reuse, expiration, amount mismatch and missed webhook confirmation');
  }finally{create.mock.restore();retrieve.mock.restore();}
};
