'use strict';
const assert=require('node:assert/strict');
const {ADMIN_COOKIE,CUSTOMER_COOKIE}=require('../src/auth');

async function navigationTest(page,base,width) {
  const config=base+'/api/config', session=base+'/api/auth/me', admin=base+'/vault-7f3a91/api/me';
  const settings=Promise.withResolvers(), account=Promise.withResolvers(), auth=Promise.withResolvers();
  await page.route(config,route=>settings.promise.then(()=>route.fulfill({json:{site_name:'Test Shop'}})),{times:1});
  await page.route(session,route=>account.promise.then(()=>route.fulfill({json:{cart_count:3,unread:1}})),{times:1});
  await page.goto(base+'/faq.html',{waitUntil:'domcontentloaded'});
  const link=page.locator('#hotbar a[href="/plugins.html"]');
  if(width<=640) await page.click('#navToggle');
  assert.ok(await link.isVisible());
  await link.focus();
  account.resolve();
  await page.getByText('3',{exact:true}).and(page.locator('#hotbar .badge')).waitFor();
  settings.resolve();
  await page.locator('.brand .name').getByText('Test Shop').waitFor();
  assert.ok(await link.evaluate(el=>el===document.activeElement));
  if(width<=640) assert.equal(await page.getAttribute('#navToggle','aria-expanded'),'true');

  for(const path of [config,session]) await page.route(path,route=>route.fulfill({status:503,json:{}}),{times:1});
  await page.goto(base+'/faq.html');
  await page.waitForFunction(()=>window.BF?.State.config);
  if(width<=640) await page.click('#navToggle');
  assert.ok(await link.isVisible());
  assert.equal(await page.locator('#hotbar .badge').count(),0);

  const currency=Promise.withResolvers();
  await page.route(admin,route=>auth.promise.then(()=>route.continue()),{times:1});
  await page.route(config,route=>currency.promise.then(()=>route.continue()),{times:1});
  await page.goto(base+'/vault-7f3a91',{waitUntil:'domcontentloaded'});
  assert.equal(await page.locator('.sidenav').count(),0);
  auth.resolve();
  await page.locator('[data-t=scripts]').click();
  currency.resolve();
  await page.locator('[data-gallery="1"]').waitFor();
  console.log('PASS navigation loading, failure, focus and admin gating at '+width);
}

async function browserTest(base) {
  if (!process.env.CHROME_PATH) return console.log('Browser checks skipped. Set CHROME_PATH.');
  const browser=await require('playwright-core').chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const page=await browser.newPage();
    await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    page.setDefaultTimeout(12000);
    await page.context().addCookies([{name:ADMIN_COOKIE,value:'admin',url:base},{name:CUSTOMER_COOKIE,value:'owner',url:base}]);
    for (const width of [390,1280]) {
      await page.setViewportSize({width,height:850});
      await navigationTest(page,base,width);
      await page.goto(base+'/plugins.html');
      await page.locator('.card .plugin-cover').first().waitFor();
      await page.goto(base+'/script.html?s=one');
      await page.locator('.gallery img').first().waitFor();
      await page.goto(base+'/vault-7f3a91');
      await page.locator('[data-t=scripts]').click();
      await page.locator('[data-gallery="1"]').click();
      await page.getByText('Add image',{exact:true}).waitFor();
      await page.setInputFiles('.modal input[type=file]',{name:'cover.png',mimeType:'image/png',
        buffer:await require('sharp')({create:{width:12,height:12,channels:3,background:'blue'}}).png().toBuffer()});
      await page.fill('.modal [name=alt]','Admin gallery '+width);
      await page.getByText('Add image',{exact:true}).click();
      await page.locator('.modal').waitFor({state:'detached'});
      await page.locator('[data-gallery="1"]').click();
      await page.locator('img[alt="Admin gallery '+width+'"]').waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Gallery exceeds viewport');
      await page.goto(base+'/custom.html#mine');
      await page.locator('[data-ref="r"] [data-action=thread]').click();
      await page.locator('.messages').getByText('Reply',{exact:true}).waitFor();
      assert.equal(await page.locator('.messages img').count(),0);
      await page.goto(base+'/vault-7f3a91');
      await page.locator('[data-t=requests]').click();
      await page.locator('[data-ref="r"] [data-action=thread]').click();
      await page.locator('.messages').getByText('Reply',{exact:true}).waitFor();
      assert.equal(await page.locator('.messages img').count(),0);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS browser desktop and mobile');
  } finally {await browser.close();}
}

module.exports=async function workflows(call,base) {
  const admin=(url,method,body)=>call('admin',url,method,body);
  assert.equal((await admin('/settings')).status,403);
  assert.equal((await admin('/outbox')).status,403);
  assert.equal((await admin('/audit')).status,403);
  assert.equal((await call('owner','/auth/me','PATCH',{bio:'Should roll back',new_password:'newpassword',current_password:'bad'})).status,400);
  assert.equal((await (await call('owner','/auth/me')).json()).user.bio,'');
  assert.equal((await fetch(base+'/api/auth/me',{headers:{cookie:'broken=%invalid'}})).status,200);
  assert.equal((await call('owner','/auth/me','PATCH',{bio:'x'.repeat(65536)})).status,413);
  assert.equal((await admin('/plugins','POST',{title:'Bad',price:0.001})).status,400);
  console.log('PASS staff restrictions, failed profile rollback, malformed cookie, body limits and fractional cent rejection');
  const created=await (await admin('/plugins','POST',{title:'Transient',price:12,active:false})).json();
  const edit='/plugins/'+created.script.id;
  assert.equal((await admin(edit+'/file','POST',{filename:'no.zip',file:'data:application/zip;base64,dGVzdA=='})).status,400);
  assert.equal((await admin(edit+'/file','POST',{filename:'real.zip',file:'data:application/zip;base64,UEsDBBQAAAAAAMOcjF2g30LWBAAAAAQAAAAKAAAAcmVhZG1lLnR4dGRlbW9QSwECFAAUAAAAAADDnIxdoN9C1gQAAAAEAAAACgAAAAAAAAAAAAAAgAEAAAAAcmVhZG1lLnR4dFBLBQYAAAAAAQABADgAAAAsAAAAAAA='})).status,200);
  assert.equal((await call('owner','/plugins/transient')).status,404);
  assert.equal((await admin(edit+'/sale','POST',{sale_price:5,sale_ends:'invalid'})).status,400);
  assert.equal((await admin(edit,'PATCH',{price:14,active:true})).status,200);
  assert.equal((await (await call('owner','/plugins/transient')).json()).script.price_now,1400);
  assert.equal((await admin(edit,'DELETE')).status,200);
  const path='/plugins/1/images';
  const file='data:image/png;base64,'+(await require('sharp')({create:{width:8,height:8,channels:3,background:'red'}}).png().toBuffer()).toString('base64');
  assert.equal((await admin(path,'POST',{file:'data:image/png;base64,dGVzdA==',alt:'Bad'})).status,400);
  const first=await (await admin(path,'POST',{file,alt:'One'})).json();
  const second=await (await admin(path,'POST',{file,alt:'Two'})).json();
  assert.equal((await admin('/plugins/2/images/'+first.id,'DELETE')).status,400);
  assert.equal((await admin(path+'/'+second.id,'PATCH',{position:0,alt:'<test>'})).status,200);
  for (const url of ['/plugins/one','/scripts/one']) {
    const {script}=await (await call('owner',url)).json();
    assert.equal(script.images[0].alt,'<test>');
  }
  assert.equal((await call('owner','/media/'+first.id)).headers.get('content-type'),'image/webp');
  const brief=async title=>(await (await call('owner','/custom-requests','POST',{title,description:'Private brief '.repeat(5)})).json()).ref;
  const ref=await brief('Withdrawn job');
  const mine='/custom-requests/'+ref;
  assert.equal((await call('other',mine+'/withdraw','POST')).status,404);
  assert.equal((await call('owner',mine+'/archive','POST')).status,200);
  assert.equal((await (await call('owner','/custom-requests/mine?archived=1')).json()).requests.length,1);
  assert.equal((await (await admin('/requests?q=Withdrawn')).json()).requests.length,1);
  assert.equal((await call('owner',mine+'/restore','POST')).status,200);
  assert.equal((await call('owner',mine+'/withdraw','POST')).status,200);
  assert.equal((await admin('/requests/'+ref+'/reject','POST',{reason:'late'})).status,409);
  const bad=await brief('Reject job');
  assert.equal((await admin('/requests/'+bad+'/reject','POST',{reason:'Outside scope'})).status,200);
  assert.equal((await admin('/requests/'+bad,'DELETE',{reason:'Closed job'})).status,200);
  assert.equal((await call('owner','/custom-requests/'+bad)).status,404);
  assert.ok((await require('../src/db').get('SELECT deleted_at FROM custom_requests WHERE ref=?',bad)).deleted_at);
  console.log('PASS reject, participant archive, restore, withdrawal, privacy, soft deletion');
  const thread='/custom-requests/r/messages';
  const unsafe='<img src=x onerror=alert(1)>';
  assert.equal((await call('other',thread)).status,404);
  assert.equal((await call('owner',thread,'POST',{text:unsafe,role:'admin'})).status,200);
  const inbox=await (await admin('/requests?q=title')).json();
  assert.equal(inbox.requests[0].unread,1);
  const {messages}=await (await admin('/requests/r/messages')).json();
  assert.equal(messages[0].role,'Customer');
  assert.equal((await admin('/requests/r/read','POST',{id:messages[0].id})).status,200);
  assert.equal((await admin('/requests/r/messages','POST',{text:'Reply'})).status,200);
  assert.equal((await (await call('owner',thread+'?after='+messages[0].id)).json()).messages.length,1);
  const denied=await fetch(base+'/api'+thread,{method:'POST',headers:{origin:'https://foreign.example'}});
  assert.equal(denied.status,403);
  assert.equal(denied.headers.get('cache-control'),'private, no-store');
  assert.equal(denied.headers.get('x-content-type-options'),'nosniff');
  console.log('PASS private thread, cursor, sender, unread, read and origin checks');
  await browserTest(base);
  const {get,run}=require('../src/db');
  assert.equal((await get("SELECT COUNT(*) n FROM outbox WHERE body LIKE '%Private brief%' OR body LIKE '%onerror%'")).n,0);
  await run("UPDATE rate_limits SET attempts=30 WHERE key='messages:1'");
  assert.equal((await call('owner',thread,'POST',{text:'Limited'})).status,429);
  console.log('PASS private notification redaction and throttling');
  assert.equal((await admin(path+'/'+first.id,'DELETE')).status,200);
  assert.equal((await call('owner','/media/'+first.id)).status,404);
  console.log('PASS gallery validation, scope, WebP, ordering, aliases and cleanup');
};
