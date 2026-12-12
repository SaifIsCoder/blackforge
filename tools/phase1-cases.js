'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
if (process.env.BLOCKFORGE_ENV !== 'test' || process.env.NODE_ENV !== 'test'
    || !require('node:path').basename(process.cwd()).startsWith('blockforge-test-')
    || process.cwd() !== require('node:path').resolve(__dirname,'..')
    || fs.existsSync('.env') || (process.env.SUPABASE_DB_URL && !/^postgresql:\/\/tester:[\w-]+@127\.0\.0\.1:\d+\/postgres$/.test(process.env.SUPABASE_DB_URL))) {
  throw new Error('Run via tools/test-phase1.js only.');
}
const { db, remoteDatabase: pg, all, get, run, tx } = require('../src/db');
const { migrate } = require('../src/migrations');
const { resolveEnvironment } = require('../src/environment');
const { createPluginOrder } = require('../src/orders');
const { fulfillOrder, hostedMethod } = require('../src/order-payment');
const raw = (sql, ...args) => db.execute({ sql, args });
const pass = label => console.log('PASS', pg ? 'PostgreSQL' : 'SQLite', label);

// Stub just the transport. The actual Supabase SDK must build scoped private storage requests.
async function storageContract() {
  const assert=require('node:assert/strict');
  const bucket={public:true,file_size_limit:25*1048576};
  const object='/blackforge-private/stripe-test/deliveries/uuid/work.zip';
  process.env.SUPABASE_URL='https://storage.invalid';
  process.env.SUPABASE_SECRET_KEY='fixture';
  global.fetch=async(input,init)=>{
    const url=new URL(input.url||input);
    assert.equal(url.origin,'https://storage.invalid');
    const path=url.pathname.slice('/storage/v1'.length);
    if(path==='/bucket/blackforge-private')return Response.json(bucket);
    if(path==='/object/upload/sign'+object){
      assert.notEqual(new Headers(init.headers).get('x-upsert'),'true');
      return Response.json({url:path+'?token=fixture'});
    }
    if(path==='/object/sign'+object){
      assert.equal(JSON.parse(init.body).expiresIn,60);
      return Response.json({signedURL:path+'?token=fixture'});
    }
    throw new Error('Unexpected storage request');
  };
  const files=require('../src/files');
  const key='uuid/work.zip';
  await assert.rejects(files.uploadLink(key),/must be private/);
  bucket.public=false;
  bucket.file_size_limit=null;
  await assert.rejects(files.uploadLink(key),/bucket upload limit/);
  bucket.file_size_limit=25*1048576;
  await assert.rejects(files.uploadLink('../file.zip'),/Invalid key/);
  assert.ok((await files.uploadLink(key)).includes('/object/upload/sign'+object));
  let location;
  await files.downloadDelivery({redirect:value=>{location=value;}},key);
  assert.ok(location.includes('/object/sign'+object) && location.endsWith('&download=work.zip'));
  console.log('PASS isolated Supabase SDK transport fixture for private bucket, size, prefix, upload and 60-second download');
}

async function cases() {
  for (const values of [
    { BLOCKFORGE_ENV:'production', SUPABASE_DB_URL:'x', STRIPE_TEST_MODE:'1' },
    { BLOCKFORGE_ENV:'production', SUPABASE_DB_URL:'x', SAFEPAY_SANDBOX:'1' },
    { BLOCKFORGE_ENV:'production', NODE_ENV:'test', SUPABASE_DB_URL:'x' },
    { VERCEL_ENV:'preview', BLOCKFORGE_ENV:'production', SUPABASE_DB_URL:'x' },
    { SUPABASE_DB_URL:'x' }, { STRIPE_TEST_MODE:'true' }, { STRIPE_SECRET_KEY:'sk_live_fake' },
    { STRIPE_TEST_MODE:'1', SAFEPAY_SANDBOX:'1' }
  ]) assert.throws(() => resolveEnvironment(values));
  const modes = [{BLOCKFORGE_ENV:'production', SUPABASE_DB_URL:'x'}, {NODE_ENV:'test'}, {STRIPE_TEST_MODE:'1'}, {SAFEPAY_SANDBOX:'1'}].map(resolveEnvironment);
  for (const key of ['schemaName','namespace','directory']) assert.equal(new Set(modes.map(m=>m[key])).size, 4);
  pass('environment isolation and live-mode rejection');

  const legacy = await db.transaction(pg ? 'migration' : 'write');
  try {
    await legacy.executeMultiple(require('../src/baseline'));
    await legacy.commit();
  } finally { legacy.close(); }
  await raw("INSERT INTO users(username,email,pass_hash) VALUES ('buyer','a@example.com','x'),('other','b@example.com','y'),('admin','c@example.com','z')");
  await raw("UPDATE users SET role='admin' WHERE id=3");
  await raw("INSERT INTO scripts(slug,title,file_name) VALUES ('one','One','original.zip'),('two','Two','two.zip')");
  await raw("INSERT INTO entitlements(user_id,script_id,locked,source) VALUES(1,1,1,'grant')");
  await raw("INSERT INTO reviews(user_id,script_id,rating,body) VALUES (1,1,5,'original')");
  await raw("INSERT INTO custom_requests(ref,user_id,title,description,quote_cents) VALUES ('r',1,'title','brief',500)");
  await raw("INSERT INTO cart_items(user_id,script_id) VALUES (2,1)");
  await raw(`INSERT INTO orders(ref,user_id,status,total_cents,method) VALUES
    ('old',1,'paid',100,'Bank'),('cancel',1,'cancelled',100,'Bank'),
    ('stripe',1,'awaiting_payment',100,'Renamed'),('safe',1,'awaiting_payment',100,'Safepay Sandbox'),
    ('reject',1,'rejected',100,'Bank'),('verify',1,'awaiting_verification',100,'Bank')`);
  await raw("INSERT INTO stripe_checkout_attempts(order_id,attempt,expires_at) VALUES (3,1,9999999999)");
  await raw("INSERT INTO order_items(order_id,script_id,title,price_cents) SELECT id,2,'Two',100 FROM orders");
  const snapshot = async () => Promise.all(['users','scripts','reviews','entitlements','custom_requests','cart_items','order_items',
    'orders'].map(async table => (await raw('SELECT ' + (table==='custom_requests'?'id,ref,user_id,contact,title,category,platform,mc_version,budget_cents,deadline,description,status,quote_cents,admin_note,created_at':table==='orders'?'id,ref,user_id,status,total_cents,method':'*') + ' FROM ' + table + ' ORDER BY 1')).rows));
  await raw("INSERT INTO custom_requests(ref,user_id,title,description,status,admin_note) VALUES ('prior',2,'Old offer','legacy','quoted','Prior reply')");
  const files = require('../src/files');
  const bytes = Buffer.from('existing protected file');
  const key = await files.storeFile('scripts','original.zip',bytes,'application/octet-stream');
  await raw('UPDATE scripts SET file_name=? WHERE id=1',key);
  const before = await snapshot();
  await raw('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, checksum TEXT, environment TEXT, applied_at TEXT)');
  await raw("INSERT INTO schema_migrations VALUES(1,'bad','test',NULL)");
  await assert.rejects(migrate(db,pg,'test'), /mismatch/);
  await raw('DROP TABLE schema_migrations');
  await raw('ALTER TABLE orders ADD COLUMN fulfillment_status TEXT');
  await assert.rejects(migrate(db,pg,'test'), /fulfillment_status/);
  await assert.rejects(raw('SELECT payment_provider FROM orders'));
  await raw('ALTER TABLE orders DROP COLUMN fulfillment_status');
  await assert.rejects(migrate(db,pg,'production'), /Test orders detected/);
  if(pg) await Promise.all([migrate(db,true,'test'),migrate(db,true,'test')]);
  else await migrate(db,false,'test');
  await migrate(db,pg,'test');
  await assert.rejects(migrate(db,pg,'production'), /mismatch/);
  assert.deepEqual(await snapshot(),before);
  assert.equal((await all('SELECT * FROM schema_migrations')).length,11);
  if (!pg) assert.deepEqual(await all('PRAGMA foreign_key_check'),[]);
  else assert.equal((await get('SELECT current_schema() AS name')).name,'blackforge_test');
  assert.deepEqual(fs.readFileSync((await files.findFile('scripts',key)).location),bytes);
  pass('legacy preservation, drift rejection, atomic rollback, replay, environment binding');

  const read = ref => get('SELECT * FROM orders WHERE ref=?', ref);
  const prior=await get("SELECT r.legacy_review,m.body,m.created_at,m.sender_id FROM custom_requests r JOIN request_messages m ON m.request_id=r.id WHERE r.ref='prior'");
  assert.deepEqual([prior.legacy_review,prior.body,prior.created_at,prior.sender_id],[1,'Prior reply',null,null]);
  assert.equal((await read('old')).currency,null);
  assert.equal((await read('old')).fulfillment_status,'fulfilled');
  assert.equal((await read('stripe')).currency,'USD');
  assert.equal(hostedMethod(await read('stripe')).id,'stripe');
  assert.equal((await read('safe')).currency,'PKR');
  assert.equal((await read('reject')).payment_status,'failed');
  await assert.rejects(run("INSERT INTO orders(ref,user_id) VALUES('missing',1)"),/require_order_snapshot/);
  await assert.rejects(run("INSERT INTO orders(ref,user_id,currency,payment_environment) VALUES('wrong',1,'USD','production')"),/require_order_snapshot/);
  await assert.rejects(run("UPDATE orders SET currency='EUR' WHERE ref='old'"),/protect_order_snapshot/);
  await assert.rejects(run('DELETE FROM scripts WHERE id=2'),/protect_product_history/);
  await assert.rejects(run('DELETE FROM orders WHERE id=1'),/protect_order_history/);
  await assert.rejects(run('DELETE FROM order_items WHERE order_id=1'),/retain_order_line/);
  await assert.rejects(run('UPDATE orders SET total_cents=5 WHERE id=1'),/freeze_order_amount/);
  await assert.rejects(run("UPDATE orders SET status='cancelled' WHERE id=1"),/freeze_paid_order/);
  await assert.rejects(run("DELETE FROM custom_requests WHERE ref='r'"),/retain_request/);
  await assert.rejects(run('DELETE FROM users WHERE id=1'),/protect_buyer_history/);
  assert.deepEqual(await snapshot(),before);
  pass('currency/provider backfill, immutable snapshots and cascade guards');

  const create = (ref,id) => tx(() => createPluginOrder(ref,1,{label:'Bank'},[{id,title:'Test',price:100}]));
  await assert.rejects(create('new',1),/Invalid automated checkout/);
  for (const ref of ['cancel','reject','old','stripe','safe']) {
    assert.equal(await fulfillOrder(await read(ref),{adminId:3}),null);
  }
  assert.equal(await fulfillOrder(await read('verify'),{adminId:3}),null);
  assert.equal((await get('SELECT locked FROM entitlements WHERE user_id=1')).locked,1);
  pass('manual fulfillment disabled, locks preserved');
}

async function hosted(BASE) {
  const { createHmac } = require('node:crypto');
  const [method] = await require('../src/order-payment').checkoutMethods();
  if (!method) {
    assert.equal(process.env.SAFEPAY_SANDBOX,'1');
    pass('Safepay blocked without settlement contract');
    return;
  }
  assert.equal((await get('SELECT COUNT(*) AS n FROM users')).n,0);
  await run("INSERT INTO users(username,email,pass_hash) VALUES ('test','test@example.com','x')");
  await run("INSERT INTO scripts(slug,title) VALUES ('one','One')");
  const order=await tx(()=>createPluginOrder('payment',1,method,[{id:1,title:'One',price:1234}]));
  await run("UPDATE orders SET method='Different label' WHERE id=1");
  const another=await tx(()=>createPluginOrder('pending',1,method,[{id:1,title:'One',price:1234}]));
  await run("INSERT INTO sessions(token,user_id,scope,expires_at) VALUES ('buyer',1,'customer','2099-01-01 00:00:00')");
  const cancel=async ref=>(await fetch(BASE+'/api/orders/'+ref+'/cancel',{method:'POST',headers:{cookie:require('../src/auth').CUSTOMER_COOKIE+'=buyer'}})).status;
  assert.equal(await cancel(another.ref),200);
  const late=await require('./fixture')(BASE,another);
  assert.equal(await late.send(),204);
  assert.equal((await get('SELECT outcome FROM payment_events WHERE event_id=?',late.event.id)).outcome,'late_payment');
  assert.equal((await get('SELECT payment_status FROM orders WHERE id=?',another.id)).payment_status,'cancelled');
  const {send,event}=await require('./fixture')(BASE,order);
  const state=async()=> (await get('SELECT payment_status FROM orders WHERE id=1')).payment_status;
  assert.equal(await send(false),400);
  assert.equal(await state(),'pending');
  const session=event.data.object;
  assert.equal(await cancel(order.ref),409);
  session.payment_status='unpaid';
  event.type='checkout.session.expired'; session.status='expired';
  await send(); assert.equal(await state(),'expired');
  await run("UPDATE stripe_checkout_attempts SET state='open' WHERE order_id=1");
  event.type='checkout.session.async_payment_failed'; session.status='complete';
  await send(); assert.equal(await state(),'failed');
  await run("UPDATE stripe_checkout_attempts SET state='open' WHERE order_id=1");
  event.type='checkout.session.completed';
  await send();
  assert.equal(await state(),'processing');
  session.payment_status='paid';
  for(const wrong of [{amount_total:1},{payment_intent:null},{currency:'eur'},{livemode:true},{client_reference_id:'wrong'}]){
    event.data.object={...session,...wrong}; await send();
    assert.equal(await state(),'processing');
  }
  event.data.object=session;
  assert.equal(await send(),204);
  assert.equal(await send(true,true),204);
  assert.equal(await state(),'paid');
  assert.equal((await get('SELECT COUNT(*) AS n FROM entitlements')).n,1);
  assert.equal((await get("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'order.%paid'")).n,1);
  const ent = await get('SELECT * FROM entitlements WHERE user_id=1');
  const access = () => require('../src/settlement').accessible(ent);
  event.data.object={id:'dp_demo',object:'dispute',livemode:false,payment_intent:session.payment_intent,currency:'usd',amount:1234};
  event.type='charge.dispute.created';
  assert.equal(await send(),204);
  assert.equal(await access(),false);
  event.data.object.id='dp_second';
  await send();
  event.type='charge.dispute.closed';
  event.data.object.status='won';
  await send();
  assert.equal(await access(),false);
  event.data.object.id='dp_demo';
  event.data.object.status='won';
  await send();
  assert.equal(await access(),true);
  event.type='charge.dispute.created';
  await send();
  assert.equal(await access(),true);
  event.type='charge.refunded';
  event.data.object.object='charge';
  event.data.object.amount_refunded=400;
  await send();
  assert.equal(await access(),true);
  event.data.object.amount_refunded=1234;
  await send();
  assert.equal(await access(),false);
  await run("INSERT INTO scripts(slug,title,active) VALUES ('retry','Retry',0)");
  const retryOrder=await tx(()=>createPluginOrder('retry',1,method,[{id:2,title:'Retry',price:1900}]));
  await require('./stripe-session-cases')(BASE,retryOrder);
  const early=await tx(()=>createPluginOrder('earliest',1,method,[{id:2,title:'Retry',price:1900}]));
  const earlyFixture=await require('./fixture')(BASE,early);
  const paid=earlyFixture.event.data.object;
  earlyFixture.event.type='charge.refunded';
  earlyFixture.event.data.object={id:'ch_demo',object:'charge',livemode:false,payment_intent:paid.payment_intent,amount:1900,currency:'usd',amount_refunded:1900};
  assert.equal(await earlyFixture.send(),503);
  earlyFixture.event.data.object=paid;
  earlyFixture.event.type='checkout.session.completed';
  assert.equal(await earlyFixture.send(),204);
  assert.equal((await get('SELECT adjustment FROM orders WHERE id=?',early.id)).adjustment,'refunded');
  assert.ok(await require('../src/util').ownsScript(1,2));
  await run("UPDATE entitlements SET locked=1 WHERE script_id=2");
  assert.equal(await require('../src/util').ownsScript(1,2),false);
  pass('early refund replay, other valid purchase and admin lock');
  await require('./project-cases')(BASE);
  await cartCases(BASE,method);
  pass('Stripe callback mismatches, replay, dispute, restoration and refund');
}

async function cartCases(base,method) {
  const key=await require('../src/files').storeFile('scripts','cart.zip',Buffer.from('test'),'application/zip');
  const plugins=[];
  for(const slug of ['cart-a','cart-b']){
    const row=await get('INSERT INTO scripts(slug,title,price_cents,file_name) VALUES(?,?,?,?) RETURNING id',slug,slug,500,key);
    plugins.push(row.id);
  }
  const call=(path,data,token='buyer')=>fetch(base+'/api/'+path,{
    headers:{cookie:require('../src/auth').CUSTOMER_COOKIE+'='+token,'Content-Type':'application/json'},
    method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
  const {mock}=require('node:test');
  const execute=mock.method(db,'execute');
  try {
    for(const slug of ['cart-a','cart-b']){
      execute.mock.resetCalls();
      const result=await call('cart?compact=1',{slug});
      assert.equal(result.status,200);
      const cart=await result.json();
      assert.equal(cart.total,cart.count*500);
      assert.equal(cart.items[0].features,undefined);
      assert.equal(execute.mock.callCount(),4);
    }
    execute.mock.resetCalls();
    const catalog=await (await call('plugins')).json();
    assert.ok(catalog.scripts.length>=3);
    assert.equal(execute.mock.callCount(),6);
  }finally{execute.mock.restore();}
  const pay=lines=>call('checkout',{key:crypto.randomUUID(),lines});
  assert.equal((await pay([{id:plugins[0],price:1},{id:plugins[1],price:500}])).status,409);
  const saved=await tx(()=>createPluginOrder('cart-saved',1,method,[{id:plugins[0],price:500,title:'cart-a'}]));
  const mixed=await pay();
  assert.equal(mixed.status,409);
  assert.equal((await mixed.json()).pending_ref,saved.ref);
  assert.equal((await (await call('plugins/cart-a',null,'third')).json()).script.pending_ref,null);
  await run('DELETE FROM cart_items WHERE script_id=? AND user_id=1',plugins[1]);
  await run('UPDATE scripts SET price_cents=600 WHERE id=?',plugins[0]);
  assert.equal((await pay()).status,409);
  await run('UPDATE scripts SET price_cents=500 WHERE id=?',plugins[0]);
  assert.equal((await (await pay()).json()).order.ref,saved.ref);
  assert.equal((await get('SELECT COUNT(*) n FROM order_items WHERE script_id=?',plugins[0])).n,1);
  pass('4 compact add queries, 6 catalog queries, buyer privacy, mixed cart, price changes and exact resume');
}

async function http(smoke) {
  const app = require('../server');
  const server = app.listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  const BASE = 'http://127.0.0.1:' + server.address().port;
  try {
    if (process.argv[2] === 'hosted') return await hosted(BASE);
    if (smoke) {
      if(pg){
        const {hashPassword}=require('../src/auth');
        for(const [name,pass,primary] of [['Notch_Admin','ForgeMaster#2024',1],['IronStaff','StaffKey#2024',0]]) {
          await run("INSERT INTO users(username,email,pass_hash,role,is_primary) VALUES(?,?,?,'admin',?)",
            name,name+'@example.test',hashPassword(pass),primary);
        }
        const key=await require('../src/files').storeFile('scripts','trial.zip',Buffer.from('UEsDBBQAAAAAAMOcjF2g30LWBAAAAAQAAAAKAAAAcmVhZG1lLnR4dGRlbW9QSwECFAAUAAAAAADDnIxdoN9C1gQAAAAEAAAACgAAAAAAAAAAAAAAgAEAAAAAcmVhZG1lLnR4dFBLBQYAAAAAAQABADgAAAAsAAAAAAA=','base64'),'application/zip');
        await run("UPDATE scripts SET file_name=?,price_cents=500 WHERE id=1",key);
      }
      const result = await promisify(execFile)(process.execPath,['tools/smoke.js'],{env:{...process.env,BASE}});
      console.log(result.stdout);
      return;
    }
    const { CUSTOMER_COOKIE, ADMIN_COOKIE } = require('../src/auth');
    for (const [token,id,scope] of [['owner',1,'customer'],['other',2,'customer'],['admin',3,'admin']]) {
      await run("INSERT INTO sessions(token,user_id,scope,expires_at) VALUES(?,?,?,'2099-01-01 00:00:00')",token,id,scope);
    }
    const call = (who,url,method='GET',body={}) => fetch(BASE + (who==='admin'?'/vault-7f3a91':'') + '/api' + url,
      {method,headers:{cookie:(who==='admin'?ADMIN_COOKIE:CUSTOMER_COOKIE)+'='+who,'Content-Type':'application/json'},
       body:method==='GET'?undefined:JSON.stringify(body)});
    assert.equal((await fetch(BASE+'/api/orders/old',{headers:{cookie:'bf_sess=owner'}})).status,401);
    assert.equal((await call('other','/orders/old')).status,404);
    const checkout = await call('other','/checkout','POST',{method:'bank',currency:'PKR',payment_provider:'stripe'});

    assert.equal(checkout.status,503);
    assert.equal((await call('owner','/orders/old')).status,200);
    assert.equal((await call('owner','/orders/cancel/claim','POST')).status,404);
    assert.equal((await call('admin','/orders/cancel/verify','POST')).status,404);
    assert.equal((await call('admin','/users/1/grant','POST',{script_id:1})).status,409);
    assert.equal((await call('admin','/users/1/lock','POST',{script_id:1})).status,400);
    assert.equal((await call('owner','/download/one')).status,403);
    assert.equal((await call('owner','/cart','POST',{script_id:1})).status,403);
    assert.equal((await (await call('admin','/scripts/2?force=1','DELETE')).json()).retired,true);
    assert.equal((await get('SELECT COUNT(*) AS n FROM order_items WHERE script_id=2')).n,6);
    assert.equal((await call('admin','/scripts/2','PATCH',{title:'Edited'})).status,200);
    assert.equal((await get('SELECT active FROM scripts WHERE id=2')).active,0);
    await require('./workflows')(call,BASE);
    pass('HTTP ownership, cancellation, grant/lock, download and forced retirement');
  } finally { server.close(); }
}
const smoke = process.argv[2] === 'smoke';
(async () => {
  try {
    if(process.argv[2]==='storage')return await storageContract();
    if(['snapshot','restore'].includes(process.argv[2])){
      const crypto=require('node:crypto');
      const hash=crypto.createHash('sha256');
      for(const table of ['users','scripts','orders','order_items','entitlements','custom_requests','custom_orders','request_offers','reviews','custom_deliveries']){
        hash.update(JSON.stringify(await all('SELECT * FROM '+table+' ORDER BY 1')));
      }
      for(const row of await all('SELECT storage_key FROM custom_deliveries ORDER BY id')){
        const f=await require('../src/files').findFile('deliveries',row.storage_key);
        hash.update(fs.readFileSync(f.location));
      }
      const digest=hash.digest('hex');
      if(process.argv[2]==='snapshot')fs.writeFileSync('snapshot.sha',digest);
      else {
        assert.equal(digest,fs.readFileSync('snapshot.sha','utf8'));
        pass('cold restore verified for ten tables and delivered bytes');
      }
      return;
    }
    if (!process.argv[2]) await cases();
    await http(smoke);
  }
  finally { await db.close(); }
})().catch(error => { console.error(error.stdout || '',error.stderr || '',error); process.exitCode=1; });
