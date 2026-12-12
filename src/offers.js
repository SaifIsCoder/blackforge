'use strict';
const {get,run,all,audit}=require('./db');
const {environment}=require('./environment');
const {checkoutMethods}=require('./order-payment');
const {makeRef}=require('./util');
const {notifyUser}=require('./notify');
const day=86400000;

async function policy() {
  if(environment!=='test'||(process.env.CUSTOM_PAYMENT_POLICY||'upfront')!=='upfront') return null;
  return (await checkoutMethods())[0] || null;
}

async function history(r,admin) {
  const offers=await all('SELECT * FROM request_offers WHERE request_id=? ORDER BY id DESC',r.id);
  const project=await get(`SELECT c.*,o.ref,o.payment_status,o.adjustment,f.revisions FROM custom_orders c
    JOIN orders o ON o.id=c.order_id JOIN request_offers f ON f.id=c.offer_id WHERE c.request_id=?`,r.id);
  if(project) project.versions=await all('SELECT id,filename,bytes,version,created_at,note,revision_note FROM custom_deliveries WHERE order_id=? ORDER BY version DESC',project.order_id);
  return {offers,project,enabled:!!await policy()};
}

async function activate(order) {
  const job=await get(`SELECT c.*,f.days,f.currency,f.amount AS agreed,r.ref AS request_ref,r.assigned_admin_id FROM custom_orders c
    JOIN request_offers f ON f.id=c.offer_id JOIN custom_requests r ON r.id=c.request_id
    WHERE c.order_id=? AND f.status='accepted' AND r.user_id=?`,order.id,order.user_id);
  if(!job || job.agreed!==order.total_cents || job.amount!==job.agreed || job.currency!==order.currency) throw new Error('Custom agreement mismatch');
  const now=Date.now();
  const state=now>job.payment_deadline?'late_review':'in_progress';
  await run('UPDATE custom_orders SET state=?,due_at=? WHERE order_id=?',state,state==='in_progress'?now+job.days*day:null,order.id);
  if(job.assigned_admin_id) await notifyUser(job.assigned_admin_id,'custom','Custom payment confirmed',job.request_ref,'/custom.html');
  await audit(null,'project.'+state,order.ref);
  return [job];
}

function mount(route) {
  route('get','/offers',({r,admin})=>history(r,admin));
  route('post','/offers',async({r,u,body:b,admin,announce,check})=>{
    check(await policy(),'Custom checkout unavailable.',503);
    check(['new','reviewing','quoted'].includes(r.status) && r.user_id && (!admin||u.id!==r.user_id));
    check(typeof b.scope==='string' && b.scope.trim().length>=4 && b.scope.length<=3000 &&
      typeof b.terms==='string' && b.terms.length<=2000 && b.currency==='USD' &&
      Number.isSafeInteger(b.amount) && b.amount>=50 && b.amount<=99999999 &&
      Number.isInteger(b.days)&&b.days>=1&&b.days<=365 && Number.isInteger(b.revisions)&&b.revisions>=0&&b.revisions<=20 &&
      Number.isSafeInteger(b.expires)&&b.expires>Date.now()&&b.expires<=Date.now()+30*day,'Invalid offer terms.',400);
    check(await require('./auth').throttle('offer:'+u.id,15,60000),'Please pause before proposing more terms.',429);
    const prior=await get("SELECT * FROM request_offers WHERE request_id=? AND status='pending'",r.id);
    check((prior?.id||null)===(b.parent_id??null),'The current offer changed. Refresh the conversation.');
    if(prior) await run("UPDATE request_offers SET status=? WHERE id=?",prior.expires<=Date.now()?'expired':'superseded',prior.id);
    const row=await get(`INSERT INTO request_offers(request_id,parent_id,proposer,side,scope,terms,amount,currency,days,revisions,expires)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,r.id,prior?.id||null,u.id,admin?'team':'customer',b.scope.trim(),b.terms,b.amount,b.currency,b.days,b.revisions,b.expires);
    await run("UPDATE custom_requests SET status='quoted' WHERE id=?",r.id);
    await announce(r,admin,'New offer');
    await audit(u,'offer.sent',r.ref,row);
    return row;
  });
  route('post','/offers/:id/:action',async({u,r,req,check,admin,announce})=>{
    const action=req.params.action;
    const f=await get("SELECT * FROM request_offers WHERE request_id=? AND id=? AND status='pending'",r.id,Number(req.params.id)||0);
    check(f && f.expires>Date.now() && ['quoted','reviewing'].includes(r.status),'Offer is no longer current.');
    const own=f.side===(admin?'team':'customer');
    check(['accept','decline','withdraw'].includes(action) && own===(action==='withdraw') &&
      (!admin || u.id!==r.user_id) && (action==='withdraw'||u.id!==f.proposer),'Only the other party may accept or decline.',403);
    let result;
    if(action==='accept'){
      if(!admin) check(await get("SELECT 1 FROM users WHERE id=? AND role='admin' AND banned=0",f.proposer)
        && (!r.assigned_admin_id || r.assigned_admin_id===f.proposer),'The assigned team member changed. Request a fresh offer.');
      const method=await policy();
      check(method && method.currency===f.currency,'Checkout unavailable.',503);
      const update=await run(`UPDATE request_offers SET status='accepted',accepted_by=?,accepted_at=datetime('now')
        WHERE id=? AND status='pending' AND expires>?`,u.id,f.id,Date.now());
      check(update.changes);
      const order=await require('./orders').createOrder(makeRef('BF'),r.user_id,method,f.amount,'custom');
      await run(`INSERT INTO custom_orders(order_id,request_id,offer_id,title,amount,payment_deadline)
        VALUES(?,?,?,?,?,?)`,order.id,r.id,f.id,r.title,f.amount,Date.now()+2*day);
      await run("UPDATE custom_requests SET status='accepted',assigned_admin_id=?,legacy_review=0 WHERE id=?",admin?u.id:f.proposer,r.id);
      result={ref:order.ref};
    } else {
      await run('UPDATE request_offers SET status=? WHERE id=?',action==='withdraw'?'withdrawn':'declined',f.id);
      await run("UPDATE custom_requests SET status='reviewing' WHERE id=?",r.id);
    }
    await audit(u,'offer.'+action,r.ref,{id:f.id});
    await announce(r,admin,'Offer '+({accept:'accepted',decline:'declined',withdraw:'withdrawn'})[action]);
    return result;
  });
}

module.exports={mount,history,activate};
