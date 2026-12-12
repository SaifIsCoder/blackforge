'use strict';
const {CUSTOMER_COOKIE,ADMIN_COOKIE}=require('../src/auth');
const {get}=require('../src/db');
const assert=require('node:assert/strict');
module.exports=async function projectUI(base,archive){
  if(!process.env.CHROME_PATH)return;
  const browser=await require('playwright-core').chromium.launch({executablePath:process.env.CHROME_PATH});
  const errors=[];
  try{
    const page=await browser.newPage();
    page.on('pageerror',e=>{console.error(e.message);errors.push(e.message);});
    page.on('dialog',dialog=>dialog.accept('Adjust the build'));
    page.setDefaultTimeout(10000);
    await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
    await page.context().addCookies([{name:ADMIN_COOKIE,value:'staff',url:base},{name:CUSTOMER_COOKIE,value:'buyer',url:base}]);
    const button=name=>page.getByText(name,{exact:true}).first();
    const open=async staff=>{
      await page.setViewportSize({width:staff?1280:390,height:900});
      await page.goto(base+(staff?'/vault-7f3a91':'/custom.html#mine'));
      if(staff)await page.locator('[data-t=requests]').click();
      const card=page.locator('[data-ref]').filter({hasText:'UI commission'});
      await card.locator('[data-action=thread]').click();
    };
    await page.setViewportSize({width:390,height:900});
    await page.goto(base+'/custom.html');
    await page.fill('#title','UI commission');
    await page.fill('#description','Implement a private commission for the owner');
    await button('Send the brief').click();
    await page.locator('[data-ref]').filter({hasText:'UI commission'}).waitFor();
    await open(true);
    await button('New offer').click();
    await page.fill('[name=scope]','Deliver a plugin');
    await page.fill('[name=price]','14');
    await button('Send offer').click();
    await button('Withdraw offer').waitFor();
    await open(false);
    await button('Counteroffer').click();
    await page.fill('[name=price]','13');
    await button('Send offer').click();
    await button('Withdraw offer').waitFor();
    await open(true);
    await button('Accept offer').click();
    await button('Project awaiting_payment').waitFor();
    const order=await get("SELECT o.* FROM orders o JOIN custom_orders c ON c.order_id=o.id WHERE c.title='UI commission'");
    assert.equal(order.total_cents,1300);
    await open(false);
    await page.getByText('Pay in full by',{exact:false}).click();
    await checkout(page,base,order);
    for(const v of [1,2]){
      await open(true);
      await page.setInputFiles('[data-delivery] input',{name:'delivery.zip',mimeType:'application/zip',buffer:Buffer.from(archive,'base64')});
      await button('Deliver version '+v).click();
      await page.locator('[data-thread]').getByText('Version '+v+' ·',{exact:false}).waitFor();
      await open(false);
      await button(v===1?'Request revision':'Complete project').click();
      await button(v===1?'Project revision_requested':'Project completed').waitFor();
    }
    for (const width of [390,1280]) {
      await page.setViewportSize({width,height:900});
      await page.context().clearCookies();
      await page.goto(base+'/account.html?next='+encodeURIComponent('https://invalid.example/out'));
      await page.fill('#ru','Shopper'+width);
      await page.fill('#re',width+'@example.test');
      await page.fill('#rp',crypto.randomUUID());
      await page.locator('#regForm button').click();
      await page.waitForURL(base+'/account.html');
      const slug='plugin-'+width;
      const key=await require('../src/files').storeFile('scripts',slug+'.zip',Buffer.from(archive,'base64'),'application/zip');
      await require('../src/db').run('INSERT INTO scripts(slug,title,file_name,price_cents) VALUES(?,?,?,?)',slug,'Checkout '+width,key,2700);
      await page.goto(base+'/plugins.html');
      await page.locator('.card a.title').filter({hasText:'Checkout '+width}).click();
      await page.click('#addBtn');
      await button('Go to cart').click();
      await page.locator('#pay').waitFor();
      await fits(page);
      await checkout(page,base,null,slug);
      await button('View purchases').click();
      const link=page.locator('a[href="/api/download/'+slug+'"]');
      await link.waitFor();
      await fits(page);
      const [download]=await Promise.all([page.waitForEvent('download'),link.click()]);
      assert.equal(require('node:fs').readFileSync(await download.path()).toString('base64'),archive);
    }
    console.log('PASS Chrome 390 and 1280 registration redirect, plugin catalog, cart, duplicate prevention, SDK handoff, signed payment and download bytes');
    assert.deepEqual(errors,[]);
    console.log('PASS Chrome customer/admin brief, offer, counter, acceptance, fixture payment, two deliveries, revision and completion');
  }finally{await browser.close();}
};

async function fits(page) {
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.ok(overflow<=1,page.url()+' overflows by '+overflow);
}

async function checkout(page,base,order,slug){
  const {mock}=require('node:test');
  const SDK=require('stripe');
  const proto=Object.getPrototypeOf(new SDK('sk_test_fixture').checkout.sessions);
  const id='cs_test_ui'+(slug?slug.replace('-',''):order.id);
  const url='https://checkout.stripe.com/test/'+id;
  const create=mock.method(proto,'create',async params=>{
    if(slug) order=await get('SELECT * FROM orders WHERE ref=?',params.client_reference_id);
    assert.equal(params.client_reference_id,order.ref);
    assert.equal(params.line_items[0].price_data.unit_amount,order.total_cents);
    return {id,mode:'payment',object:'checkout.session',livemode:false,client_reference_id:order.ref,
      amount_total:order.total_cents,currency:'usd',status:'open',payment_status:'unpaid',url};
  });
  try {
    await page.route(url,route=>route.fulfill({body:'Isolated provider boundary'}));
    const start=slug?'#pay':'#start';
    await page.locator(start).waitFor();
    await fits(page);
    await page.click(start);
    await page.waitForURL(url);
    if(slug) {
      assert.equal(order.total_cents,2700);
      assert.equal((await page.request.get(base+'/api/download/'+slug)).status(),403);
      const duplicate=await page.request.post(base+'/api/cart',{data:{slug}});
      assert.equal(duplicate.status(),409);
      assert.equal((await duplicate.json()).pending_ref,order.ref);
      await page.goto(base+'/plugin.html?s='+slug);
      await page.locator('#buyArea').getByText('Resume payment').waitFor();
      // Reproduce a stale cart left over from a checkout on the previous client.
      await require('../src/db').run('INSERT INTO cart_items(user_id,script_id) SELECT ?,id FROM scripts WHERE slug=?',order.user_id,slug);
      await page.goto(base+'/cart.html');
      await page.locator('#pay').filter({hasText:'Resume payment'}).waitFor();
      await fits(page);
      const retrieve=mock.method(proto,'retrieve',async sid=>{
        assert.equal(sid,id);
        return {id,mode:'payment',object:'checkout.session',livemode:false,client_reference_id:order.ref,
          amount_total:order.total_cents,currency:'usd',status:'open',payment_status:'unpaid',url};
      });
      try {
        await page.click('#pay');
        await page.waitForURL(url);
        assert.equal(retrieve.mock.callCount(),1);
        assert.equal(create.mock.callCount(),1);
        assert.equal((await get('SELECT COUNT(*) n FROM orders WHERE user_id=?',order.user_id)).n,1);
      }finally{retrieve.mock.restore();}
    }
    const fixture=await require('./fixture')(base,order,id);
    const results=await Promise.all([fixture.send(),fixture.send(true,true)]);
    assert.deepEqual(results,[204,204]);
    assert.equal((await get("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND title='Payment confirmed' AND body=?",order.user_id,order.ref)).n,1);
    await page.goto(base+'/order.html?payment=returned&ref='+order.ref);
    await page.locator('#root [role=status]').filter({hasText:'Payment paid'}).waitFor();
  }finally{create.mock.restore();}
}
