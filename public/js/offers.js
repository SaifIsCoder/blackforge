'use strict';
window.offerPanel=function(box,path,api,esc,toast,admin,refresh){
  const pane=document.createElement('div');
  box.append(pane);
  let version='';
  return data=>{
    const {offers,enabled,project}=data;
    const pending=offers.find(f=>f.status==='pending');
    const active=pending && pending.expires>Date.now();
    const closed=project && project.payment_deadline<=Date.now();
    const signature=JSON.stringify([offers,project,active,data.status,enabled,closed]);
    if(version===signature)return;
    version=signature;
    const actions=f=>f.side===(admin?'team':'customer')
      ? '<button class="btn sm" data-choice="withdraw">Withdraw offer</button>'
      : '<button class="btn emerald sm" data-choice="accept">Accept offer</button> <button class="btn red sm" data-choice="decline">Decline</button>';
    pane.innerHTML=offers.map(f=>`<section class="notice">
      <h3>${esc(f.side)} offer #${f.id} · ${esc(f.status==='pending'&&!active?'expired':f.status)}</h3>
      <strong>USD ${(f.amount/100).toFixed(2)} · ${f.days} days from payment · ${f.revisions} revisions</strong>
      <p>${esc(f.scope)}</p><p>${esc(f.terms)}</p>
      <p>Expires ${new Date(f.expires).toLocaleString()}</p>
      ${active && pending.id===f.id && (enabled || f.side===(admin?'team':'customer')) ? actions(f):''}
    </section>`).join('')+
      (project?`<h3>Project ${esc(project.state)}</h3><p>${esc(project.ref)} · ${esc(project.adjustment==='none'?project.payment_status:project.adjustment)}</p>
        ${closed&&project.payment_status!=='paid'?'Payment window closed. Contact support.':!admin&&project.payment_status!=='paid'?`<a class="btn emerald" href="/order.html?ref=${encodeURIComponent(project.ref)}">Pay in full by ${new Date(project.payment_deadline).toLocaleString()}</a>`:''}`:'')+
      (enabled&&['new','quoted','reviewing'].includes(data.status)?`<details><summary class="btn gold sm">${active?'Counteroffer':'New offer'}</summary>
      <form class="stack panel">
        <label>Scope<textarea name="scope" required minlength="4" maxlength="3000">${esc(pending?.scope)}</textarea></label>
        <label>Price (USD)<input name="price" type="number" required step=".01" min=".5" max="999999.99" value="${pending?pending.amount/100:''}"></label>
        <label>Days after payment<input name="days" type="number" min="1" max="365" required value="${pending?.days||7}"></label>
        <label>Revisions<input name="revisions" type="number" min="0" max="20" required value="${pending?.revisions??1}"></label>
        <label>Offer valid for hours<input name="hours" type="number" required min="1" max="720" value="48"></label>
        <label>Terms<textarea name="terms" maxlength="2000">${esc(pending?.terms)}</textarea></label>
        <p>Test checkout requires full payment within 48 hours of acceptance.</p>
        <button class="btn emerald">Send offer</button></form></details>`:'');
    if(project){
      const p=project;
      const ready=p.payment_status==='paid' && ['partial','none'].includes(p.adjustment) && p.state!=='cancelled';
      const action=(id,label)=>`<button class="btn sm" data-job="${id}">${label}</button>`;
      pane.insertAdjacentHTML('beforeend',`
        <p>${p.used_revisions} of ${p.revisions} revisions used · ${p.due_at?'Due '+new Date(p.due_at).toLocaleString():'Start pending'}</p>
        ${p.versions.map(d=>`<article class="panel"><b>Version ${d.version} · ${esc(d.created_at)} UTC</b>
          <p>${esc(d.note)}</p>${d.revision_note?'<p>Revision requested · '+esc(d.revision_note)+'</p>':''}
          ${ready?`<a class="btn sm" href="${admin?location.pathname.replace(/\/$/,'')+'/api':''}${path}/deliveries/${d.id}">Download ${esc(d.filename)}</a>`:''}</article>`).join('')}
        ${ready&&admin&&['in_progress','revision_requested'].includes(p.state)?`<form class="stack" data-delivery>
          <label>ZIP or JAR<input type="file" required accept=".zip,.jar"></label>
          <label>Delivery notes<textarea maxlength="2000"></textarea></label>
          <button class="btn emerald">Deliver version ${p.used_revisions+1}</button></form>`:''}
        ${ready&&!admin&&p.state==='delivered'?(p.used_revisions<p.revisions?action('revision','Request revision'):'')+action('complete','Complete project'):''}
        ${data.canCancel&&['refunded','lost'].includes(p.adjustment)&&!['completed','cancelled'].includes(p.state)?action('cancel-project','Cancel after reversal'):''}
      `);
      const delivery=pane.querySelector('[data-delivery]');
      if(delivery)delivery.onsubmit=async e=>{
        e.preventDefault();
        const button=delivery.querySelector('button');
        button.disabled=true;
        try{
          const file=delivery.querySelector('input').files[0];
          const {key,url}=await api(path+'/uploads',{method:'POST',body:{filename:file.name,bytes:file.size}});
          const body={key,note:delivery.querySelector('textarea').value};
          if(url){
            const result=await fetch(url,{method:'PUT',body:file,headers:{'Content-Type':'application/zip','x-upsert':'false'}});
            if(!result.ok)throw new Error('Upload failed. Try again.');
          }else body.data=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.onerror=reject;
            reader.readAsDataURL(file);
          });
          await api(path+'/deliveries',{method:'POST',body});
          await refresh();
        }catch(e){toast(e.message,'err');button.disabled=false;}
      };
      pane.querySelectorAll('[data-job]').forEach(b=>b.onclick=async()=>{
        const note=b.dataset.job==='revision'?prompt('Describe the changes needed'):'';
        if(note===null||!confirm(b.textContent+'?'))return;
        try{await api(path+'/'+b.dataset.job,{method:'POST',body:{note}});await refresh();}
        catch(e){toast(e.message,'err');}
      });
    }
    async function submit(button,url,body){
      button.disabled=true;
      try{await api(path+'/offers'+url,{method:'POST',body});version='';await refresh();}
      catch(e){toast(e.message,'err');button.disabled=false;}
    }
    const form=pane.querySelector('details form');
    if(form)form.onsubmit=e=>{
      e.preventDefault();
      const v=Object.fromEntries(new FormData(form));
      submit(form.querySelector('button'),'',{parent_id:pending?.id,scope:v.scope,amount:Math.round(Number(v.price)*100),
        currency:'USD',days:Number(v.days),revisions:Number(v.revisions),terms:v.terms,expires:Date.now()+3600000*Number(v.hours)});
    };
    pane.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
      if(confirm(b.textContent+' for USD '+(pending.amount/100).toFixed(2)+'?'))submit(b,'/'+pending.id+'/'+b.dataset.choice,{});
    });
  };
};
