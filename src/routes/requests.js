'use strict';
const express=require('express');
const {all,get,run,tx,audit}=require('../db');
const {clean,asyncRoute}=require('../util');
const {requireAuth,requireAdmin}=require('../auth');
const N=require('../notify');

function check(ok,message='This request has changed.',status=409) {
  if (!ok) throw Object.assign(new Error(message),{publicStatus:status});
}

async function announce(r,admin,subject) {
  if(admin && r.user_id) await N.notifyUser(r.user_id,'custom',subject,r.ref,'/custom.html#mine');
  if(!admin) {
    const staff=await all("SELECT id FROM users WHERE role='admin' AND banned=0 AND (id=? OR is_primary=1 OR ?=0)",
      r.assigned_admin_id,r.assigned_admin_id||0);
    for(const u of staff) await N.notifyUser(u.id,'custom',subject,r.ref,'/custom.html');
  }
}

module.exports=function requests(admin) {
  const router=express.Router();
  router.use(admin?requireAdmin:requireAuth,(req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    req.actor=admin?req.admin:req.user;
    next();
  });
  const where=admin?'(r.assigned_admin_id IS NULL OR r.assigned_admin_id=? OR ?=1)':'r.user_id=?';
  const params=u=>admin?[u.id,u.is_primary]:[u.id];
  const visible='r.deleted_at IS NULL AND '+where;
  router.get(admin?'/':'/mine',asyncRoute(async(req,res)=>{
    const {actor:u,query:q}=req;
    const term='%'+clean(q.q,80).toLowerCase()+'%';
    const offset=Math.min(1000000,Math.max(0,parseInt(q.offset)||0));
    const rows=await all(`SELECT r.*,u.username,c.state AS project_state,c.due_at,o.adjustment,COALESCE(p.archived,0) AS archived,
      (SELECT COUNT(*) FROM request_messages m WHERE m.request_id=r.id AND m.id>COALESCE(p.last_read,0)
        AND (m.sender_id IS NULL OR m.sender_id<>?)) AS unread
      FROM custom_requests r LEFT JOIN custom_orders c ON c.request_id=r.id LEFT JOIN orders o ON o.id=c.order_id LEFT JOIN users u ON u.id=r.user_id
      LEFT JOIN request_participants p ON p.request_id=r.id AND p.user_id=?
      WHERE ${visible} AND COALESCE(p.archived,0)=?
      AND (lower(r.title) LIKE ? OR lower(r.ref) LIKE ?)
      AND (r.status=? OR ?='') AND (c.state=? OR ?='') ORDER BY CASE WHEN c.state IN ('in_progress','revision_requested') THEN 0 ELSE 1 END,c.due_at,r.id DESC LIMIT 21 OFFSET ?`,
      u.id,u.id,...params(u),Number(q.archived==='1'),term,term,clean(q.status,30),clean(q.status,30),clean(q.project,30),clean(q.project,30),offset);
    res.json({requests:rows.slice(0,20),more:rows.length>20});
  }));

  // Read authorization and mutations share the same transaction snapshot.
  function route(method,path,handler) {
    router[method]('/:ref'+path,asyncRoute(async(req,res)=>{
      const u=req.actor;
      const result=await tx(async()=>{
        const r=await get(`SELECT r.* FROM custom_requests r WHERE r.ref=? AND ${visible}`,req.params.ref,...params(u));
        check(r,'Request not found.',404);
        return handler({r,u,admin,req,body:req.body||{},check,announce});
      });
      if(typeof result==='function') return result(res);
      res.json(result||{ok:true});
    }));
  }
  route('get','',({r})=>({request:r}));
  for(const action of ['archive','restore']) route('post','/'+action,async({u,r})=>{
    await run(`INSERT INTO request_participants(request_id,user_id,archived) VALUES(?,?,?)
      ON CONFLICT(request_id,user_id) DO UPDATE SET archived=excluded.archived`,r.id,u.id,Number(action==='archive'));
    await audit(u,'request.'+action,r.ref);
  });
  if(admin) route('post','/assign',async({u,r})=>{
    check(['new','reviewing','quoted'].includes(r.status));
    await run("UPDATE request_offers SET status='withdrawn' WHERE request_id=? AND side='team' AND proposer<>? AND status='pending'",r.id,u.id);
    await run("UPDATE custom_requests SET assigned_admin_id=?,status='reviewing' WHERE id=?",u.id,r.id);
    await audit(u,'request.assigned',r.ref);
  });
  for(const action of admin?['reject','delete']:['withdraw']) {
    const remove=action==='delete';
    route(remove?'delete':'post',remove?'':'/'+action,async({r,u,body})=>{
      check(['new','reviewing','quoted',...(remove?['declined','withdrawn']:[])].includes(r.status));
      const reason=clean(body.reason,500);
      check(!admin||reason.length>=3,'Give a reason for this action.',400);
      await run("UPDATE request_offers SET status='withdrawn' WHERE request_id=? AND status='pending'",r.id);
      const status=remove?'deleted':admin?'declined':'withdrawn';
      await run(`UPDATE custom_requests SET status=?,close_reason=?,closed_by=?${remove?",deleted_at=datetime('now')":''} WHERE id=?`,
        status,reason,u.id,r.id);
      await audit(u,'request.'+action,r.ref);
      await announce(r,admin,'Request '+status);
    });
  }
  require('../offers').mount(route);
  require('../delivery').mount(route,admin);
  route('get','/messages',async({r,u,req})=>{
    const after=Number(req.query.after||0);
    check(Number.isSafeInteger(after)&&after>=0,'Invalid cursor.',400);
    const messages=await all(`SELECT m.id,m.body,m.role,m.kind,m.created_at,u.username
      FROM request_messages m LEFT JOIN users u ON u.id=m.sender_id
      WHERE m.request_id=? AND m.id>? ORDER BY m.id LIMIT 51`,r.id,after);
    return {...await require('../offers').history(r,admin),canCancel:!!(admin&&u.is_primary),messages:messages.slice(0,50),more:messages.length>50,status:r.status};
  });
  route('post','/read',async({r,u,body})=>{
    check(Number.isSafeInteger(body.id)&&await get('SELECT 1 FROM request_messages WHERE id=? AND request_id=?',body.id,r.id),'Invalid cursor.',400);
    await run(`INSERT INTO request_participants(request_id,user_id,last_read) VALUES(?,?,?)
      ON CONFLICT(request_id,user_id) DO UPDATE SET last_read=excluded.last_read
      WHERE request_participants.last_read<excluded.last_read`,r.id,u.id,body.id);
  });
  route('post','/messages',async({r,u,body})=>{
    check(['new','reviewing','quoted','accepted'].includes(r.status));
    check(typeof body.text==='string' && body.text.trim() && body.text.length<=3000,'Enter a message up to 3000 characters.',400);
    check(await require('../auth').throttle('messages:'+u.id,30,60000),'Please pause before sending more messages.',429);
    const saved=await get(`INSERT INTO request_messages(request_id,sender_id,role,kind,body,created_at)
      VALUES(?,?,?,'text',?,datetime('now')) RETURNING id`,r.id,u.id,admin?'Team':'Customer',body.text.trim());
    await run('UPDATE request_participants SET archived=0 WHERE request_id=? AND user_id<>?',r.id,u.id);
    await announce(r,admin,'New message');
    return saved;
  });
  router.use((error,req,res,next)=>error.publicStatus?
    res.status(error.publicStatus).json({error:error.message}):next(error));
  return router;
};
