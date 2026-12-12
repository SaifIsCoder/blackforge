'use strict';
const sharp = require('sharp');
const {get,run,tx,all,audit} = require('./db');
const {asyncRoute} = require('./util');

async function image(req,res) {
  const row=await get(`SELECT m.content FROM plugin_images m JOIN scripts s ON s.id=m.script_id
    WHERE m.id=? AND (s.active=1 OR ?=1)`, Number(req.params.id)||0, Number(!!req.admin));
  if (!row) return res.sendStatus(404);
  res.type('image/webp').set('Cache-Control','private, no-store').send(Buffer.from(row.content,'base64'));
}

async function decode(data) {
  const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
  if(!match) return;
  const input=Buffer.from(match[2],'base64');
  if(input.length>2*1024*1024) return;
  const pipeline=sharp(input,{limitInputPixels:16000000,failOn:'warning'});
  const meta=await pipeline.metadata();
  if(meta.format!==match[1] || meta.pages>1) return;
  return (await pipeline.rotate().resize({width:1440,height:1080,fit:'inside',withoutEnlargement:true})
    .webp({quality:82}).toBuffer()).toString('base64');
}

function mount(router) {
  const base='/scripts/:id/images';
  router.post(base,asyncRoute(async(req,res)=>{
    const id=Number(req.params.id)||0;
    const alt=String(req.body.alt||'').trim();
    const content=await decode(req.body.file).catch(()=>null);
    if(!content || !alt || alt.length>180) return res.status(400).json({error:'Choose a PNG, JPEG or WebP up to 2 MB and describe it in 180 characters.'});
    const saved=await tx(async()=>{
      if(!await get('SELECT 1 FROM scripts WHERE id=?',id)) return;
      const rows=await all('SELECT position FROM plugin_images WHERE script_id=? ORDER BY position DESC',id);
      if(rows.length>=10) return;
      const row=await get('INSERT INTO plugin_images(script_id,alt,position,content) VALUES(?,?,?,?) RETURNING id',id,alt,(rows[0]?.position||0)+1,content);
      await audit(req.admin,'plugin.image.add',id,{image:row.id});
      return row;
    });
    if(!saved) return res.status(409).json({error:'Check the plugin and the ten-image limit.'});
    res.json(saved);
  }));
  for(const method of ['patch','delete']) router[method](base+'/:image',asyncRoute(async(req,res)=>{
    const id=Number(req.params.id)||0;
    const changed=await tx(async()=>{
      const rows=await all('SELECT id,alt FROM plugin_images WHERE script_id=? ORDER BY position,id',id);
      const at=rows.findIndex(r=>r.id===Number(req.params.image));
      if(at<0) return false;
      const [row]=rows.splice(at,1);
      if(method==='delete') await run('DELETE FROM plugin_images WHERE id=?',row.id);
      else {
        const dest=req.body.position??at;
        const alt=String(req.body.alt??row.alt).trim();
        if(!Number.isInteger(dest)||dest<0||dest>rows.length||!alt||alt.length>180) return false;
        rows.splice(dest,0,{...row,alt});
      }
      for(const [i,r] of rows.entries()) await run('UPDATE plugin_images SET position=?,alt=? WHERE id=?',i,r.alt,r.id);
      await audit(req.admin,'plugin.image.'+method,id,{image:row.id});
      return true;
    });
    if(!changed) return res.status(400).json({error:'Check the image and its position.'});
    res.json({ok:true});
  }));
}
module.exports={mount,image};
