'use strict';
const {randomUUID}=require('node:crypto');
const {get,run,all,audit}=require('./db');
const files=require('./files');
const {clean}=require('./util');
const yauzl=require('yauzl');

// Verify local headers and decompressed contents, not just the central directory.
async function validArchive(buffer) {
  if(buffer.length<22 || buffer.readUInt32LE(0)!==0x04034b50) return false;
  const {crc32}=require('node:zlib');
  let zip;
  try {
    zip=await yauzl.fromBufferPromise(buffer,{lazyEntries:true,strictFileNames:true});
    if(zip.entryCount>10000) return false;
    let size=0,files=0;
    const names=new Set();
    for await(const entry of zip.eachEntry()){
      size+=entry.uncompressedSize;
      const name=entry.fileName.toLowerCase();
      if(size>250*1024*1024 || entry.isEncrypted() || /[:\x00-\x1f]/.test(name) ||
          names.has(name) || ![0,8].includes(entry.compressionMethod) || (entry.externalFileAttributes>>>28)===10) return false;
      names.add(name);
      const header=await zip.readLocalFileHeaderPromise(entry);
      if(!header.fileName.equals(entry.fileNameRaw) || header.compressionMethod!==entry.compressionMethod) return false;
      let checksum=0;
      for await(const chunk of await zip.openReadStreamPromise(entry)) checksum=crc32(chunk,checksum);
      if(checksum!==entry.crc32) return false;
      if(!name.endsWith('/')) files++;
    }
    return files>0;
  } catch { return false; }
  finally { zip?.close(); }
}

async function paid({r,check}) {
  const job=await get(`SELECT c.*,f.revisions,o.adjustment,o.payment_status FROM custom_orders c
    JOIN request_offers f ON f.id=c.offer_id JOIN orders o ON o.id=c.order_id WHERE c.request_id=?`,r.id);
  check(job && job.payment_status==='paid' && ['none','partial'].includes(job.adjustment) && !['cancelled','late_review'].includes(job.state),
    'Delivery is unavailable for this payment.',403);
  return job;
}

async function transition(ctx,job,state) {
  const {u,r,admin,announce,check}=ctx;
  const result=await run('UPDATE custom_orders SET state=? WHERE order_id=? AND state=?',state,job.order_id,job.state);
  check(result.changes);
  if(['completed','cancelled'].includes(state)){
    await run('UPDATE custom_requests SET status=? WHERE id=?',state==='completed'?'done':state,r.id);
    await run('UPDATE orders SET fulfillment_status=? WHERE id=?',state==='completed'?'fulfilled':'cancelled',job.order_id);
  }
  await audit(u,'project.'+state,r.ref,{order:job.order_id});
  await announce(r,admin,'Project '+state.replaceAll('_',' '));
}

function mount(route,admin) {
  route('get','/deliveries/:id',async ctx=>{
    const job=await paid(ctx);
    const file=await get('SELECT storage_key FROM custom_deliveries WHERE id=? AND order_id=?',Number(ctx.req.params.id)||0,job.order_id);
    ctx.check(file,'Unknown version.',404);
    await audit(ctx.u,'delivery.download',ctx.r.ref,{versionId:ctx.req.params.id});
    return res=>files.downloadDelivery(res,file.storage_key);
  });
  if(!admin){
    route('post','/revision',async ctx=>{
      const job=await paid(ctx);
      const note=clean(ctx.body.note,2000);
      ctx.check(job.state==='delivered' && job.used_revisions<job.revisions && note.length>=3,'A revision and a reason are required.');
      await run('UPDATE custom_deliveries SET revision_note=? WHERE order_id=? AND version=?',note,job.order_id,job.used_revisions+1);
      await run('UPDATE custom_orders SET used_revisions=used_revisions+1 WHERE order_id=?',job.order_id);
      await transition(ctx,job,'revision_requested');
    });
    route('post','/complete',async ctx=>{
      const job=await paid(ctx);
      ctx.check(job.state==='delivered');
      await transition(ctx,job,'completed');
    });
    return;
  }
  route('post','/cancel-project',async ctx=>{
    ctx.check(ctx.u.is_primary,'Primary administrator required.',403);
    const job=await get('SELECT c.*,o.adjustment FROM custom_orders c JOIN orders o ON o.id=c.order_id WHERE c.request_id=?',ctx.r.id);
    ctx.check(job && ['refunded','lost'].includes(job.adjustment) && !['completed','cancelled'].includes(job.state),'Resolve the payment exception first.');
    await transition(ctx,job,'cancelled');
  });
  route('post','/uploads',async ctx=>{
    const job=await paid(ctx);
    const {check,u,body}=ctx;
    check(['in_progress','revision_requested'].includes(job.state));
    check(typeof body.filename==='string' && /^[a-z0-9][a-z0-9._-]{0,100}\.(zip|jar)$/i.test(body.filename)
      && Number.isSafeInteger(body.bytes)&&body.bytes>0&&body.bytes<=(files.direct?25:files.uploadLimit)*1048576,
      'Use a ZIP or JAR with a simple filename within the upload limit.',400);
    check(await require('./auth').throttle('delivery:'+u.id,12,60000),'Upload rate exceeded.',429);
    for(const old of await all('SELECT storage_key FROM delivery_uploads WHERE expires<? LIMIT 3',Date.now()-3600000)){
      await files.removeUpload(old.storage_key);
      await run('DELETE FROM delivery_uploads WHERE storage_key=?',old.storage_key);
    }
    const key=randomUUID()+'/'+body.filename;
    await run('INSERT INTO delivery_uploads(storage_key,order_id,actor,expires,bytes,version) VALUES(?,?,?,?,?,?)',
      key,job.order_id,u.id,Date.now()+7200000,body.bytes,job.used_revisions+1);
    return {key,url:await files.uploadLink(key)};
  });
  route('post','/deliveries',async ctx=>{
    const job=await paid(ctx);
    const {check,body,u}=ctx;
    check(['in_progress','revision_requested'].includes(job.state));
    const upload=await get('SELECT * FROM delivery_uploads WHERE storage_key=? AND actor=? AND order_id=? AND expires>?',
      clean(body.key,160),u.id,job.order_id,Date.now());
    check(upload && upload.version===job.used_revisions+1,'Upload expired or already used.');
    const key=upload.storage_key;
    let bytes;
    if(files.direct) {
      const file=await files.findFile('deliveries',key);
      check(file,'Upload the file before delivery.',400);
      bytes=Buffer.from(await new Response(file.stream).arrayBuffer());
    } else bytes=Buffer.from(clean(body.data,36*1024*1024),'base64');
    check(bytes.length===upload.bytes && await validArchive(bytes),'Invalid or unsafe archive.',400);
    if(!files.direct) {
      // A serializable retry may encounter bytes staged by the rolled-back transaction.
      const existing=await files.findFile('deliveries',key);
      if(existing){
        const stored=existing.location?await require('node:fs/promises').readFile(existing.location)
          :Buffer.from(await new Response(existing.stream).arrayBuffer());
        check(stored.equals(bytes),'Reservation already contains different data.');
      } else await files.writePrivate('deliveries',key,bytes,'application/zip');
    }
    await run(`INSERT INTO custom_deliveries(order_id,version,storage_key,uploaded_by,filename,bytes,note)
      VALUES(?,?,?,?,?,?,?)`,job.order_id,upload.version,key,u.id,key.split('/')[1],bytes.length,clean(body.note,2000));
    await run('DELETE FROM delivery_uploads WHERE storage_key=?',key);
    await transition(ctx,job,'delivered');
  });
}

module.exports={mount,validArchive};
