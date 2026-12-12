'use strict';
module.exports=async function fixture(base,o,boundId) {
  if(process.env.NODE_ENV!=='test'||!base.startsWith('http://127.0.0.1:')) throw new Error('Test only');
  const id=boundId||'cs_test_'+o.id;
  if(!boundId) await require('../src/db').run("INSERT INTO stripe_checkout_attempts(order_id,attempt,session_id,state,expires_at) VALUES(?,1,?,'open',9999999999)",o.id,id);
  const event={livemode:false,type:'checkout.session.completed',data:{object:{
    id,payment_intent:'pi_'+o.id,mode:'payment',object:'checkout.session',status:'complete',
    payment_status:'paid',currency:'usd',amount_total:o.total_cents,livemode:false,client_reference_id:o.ref
  }}};
  return {event,async send(valid=true,replay=false){
    if(!replay) event.id='evt_'+crypto.randomUUID().replaceAll('-','');
    const body=JSON.stringify(event);
    const stamp=Math.floor(Date.now()/1000);
    const sig=require('node:crypto').createHmac('sha256',valid?'whsec_fixture':'wrong').update(stamp+'.'+body).digest('hex');
    return (await fetch(base+'/api/payments/stripe/webhook',{method:'POST',body,headers:{'Content-Type':'application/json','stripe-signature':'t='+stamp+',v1='+sig}})).status;
  }};
};
