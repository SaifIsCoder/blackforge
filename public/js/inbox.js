'use strict';
window.requestInbox=function(root,api,esc,toast,admin){
  const base=admin?'/requests':'/api/custom-requests';
  let offset=0;
  root.innerHTML=`<section class="stack" id="mineHead"><h2>Custom requests</h2>
    <form class="row"><input aria-label="Search requests" placeholder="Title or reference" name="q">
    <select aria-label="Status" name="status"><option value="">All statuses</option>
      ${['new','reviewing','quoted','accepted','declined','withdrawn','done'].map(s=>'<option>'+s+'</option>').join('')}</select>
    <select name="project" aria-label="Project state"><option value="">All projects</option>
    ${['awaiting_payment','in_progress','delivered','revision_requested','late_review','completed','cancelled'].map(s=>'<option value="'+s+'">'+s.replaceAll('_',' ')+'</option>').join('')}</select>
    <label><input type="checkbox"  name="archived" value="1"> Archived</label>
    <button class="btn sm">Search</button></form>
    <div class="stack" data-results aria-live="polite"></div></section>`;
  const form=root.querySelector('form'),results=root.querySelector('[data-results]');
  const button=(action,label)=>`<button class="btn sm" data-action="${action}">${label}</button>`;
  async function load(){
    const params=new URLSearchParams(new FormData(form));
    params.set('offset',offset);
    results.innerHTML='<p>Loading requests…</p>';
    try{
      const {requests,more}=await api(base+(admin?'':'/mine')+'?'+params);
      results.innerHTML=requests.map(r=>{
        const open=['new','reviewing','quoted'].includes(r.status);
        return `<article class="panel" data-ref="${esc(r.ref)}">
          <div class="spread"><h3>${esc(r.title)}</h3><span class="pill blue">${esc(r.status)}</span></div>
          <p class="muted">${esc([r.ref,r.username,r.category,r.platform,r.mc_version,r.deadline].filter(Boolean).join(' · '))}</p>
          ${r.project_state?`<p class="notice">${esc(r.project_state.replaceAll('_',' '))} · ${esc(r.adjustment)} ${r.due_at?' · Due '+new Date(r.due_at).toLocaleString():''}
          ${['in_progress','revision_requested'].includes(r.project_state)&&r.due_at<Date.now()?'<strong>Overdue</strong>':''}</p>`:''}
          <p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(r.description)}</p>
          ${admin&&r.contact?'<p>Contact '+esc(r.contact)+'</p>':''}
          ${r.budget_cents?'<p>Budget '+(r.budget_cents/100).toFixed(2)+'</p>':''}
          ${r.legacy_review?'<p class="notice warn">Historical terms need confirmation before payment.</p>':''}
          ${r.quote_cents?'<p>Prior quote '+(r.quote_cents/100).toFixed(2)+'</p>':''}
          <p> ${esc(r.close_reason)}</p>
          <div class="row">${r.archived?button('restore','Restore'):button('archive','Archive')}
          ${open?(admin?button('assign','Take request')+button('reject','Reject'):button('withdraw','Withdraw')):''}
          ${admin&&(open||['declined','withdrawn'].includes(r.status))?button('delete','Delete'):''}</div>
          <button class="btn lapis sm" data-action="thread">Conversation (${r.unread})</button>
          <div data-thread></div></article>`;
      }).join('')||'<p class="muted">No matching requests.</p>';
      results.insertAdjacentHTML('beforeend','<div class="row">'+(offset?button('previous','Previous'):'')+(more?button('next','Next'):'')+'</div>');
    }catch(e){results.textContent=e.message;}
  }
  form.onsubmit=e=>{e.preventDefault();offset=0;load();};
  results.onclick=async e=>{
    const b=e.target.closest('[data-action]');
    if(!b)return;
    const action=b.dataset.action;
    if(['previous','next'].includes(action)){offset+=action==='next'?20:-20;return load();}
    const card=b.closest('[data-ref]');
    const path=base+'/'+encodeURIComponent(card.dataset.ref);
    if(action==='thread'){
      const pane=card.querySelector('[data-thread]');
      if(pane.childElementCount){pane.replaceChildren();return;}
      const box=document.createElement('section');
      box.className='stack conversation';
      pane.append(box);
      box.innerHTML=`<div role="log" class="messages"></div><span role="status">Loading conversation…</span>
        <form><label>Message<textarea required maxlength="3000" rows="3"></textarea></label>
        <button class="btn emerald sm">Send message</button></form>`;
      const log=box.querySelector('.messages'),state=box.querySelector('[role=status]'),compose=box.querySelector('form');
      const offers=window.offerPanel(box,path,api,esc,toast,admin,poll);
      let after=0,read=0,running=false,timer;
      async function poll(){
        if(!box.isConnected||running)return;
        clearTimeout(timer);
        running=true;
        let delay=5000;
        try{
          if(document.hidden)return;
          const data=await api(path+'/messages?after='+after);
          if(!box.isConnected)return;
          offers(data);
          card.querySelector('.spread .pill').textContent=data.status;
          if(!['new','reviewing','quoted'].includes(data.status)){
            card.querySelectorAll('[data-action=withdraw],[data-action=reject],[data-action=assign]').forEach(x=>x.remove());
            if(!['declined','withdrawn'].includes(data.status))card.querySelector('[data-action=delete]')?.remove();
          }
          compose.hidden=!['new','reviewing','quoted','accepted'].includes(data.status);
          const follow=log.scrollHeight-log.clientHeight-log.scrollTop<50;
          for(const msg of data.messages){
            if(msg.id<=after)continue;
            log.insertAdjacentHTML('beforeend',`<div class="notice"><b>${esc(msg.role)} ${esc(msg.username)}</b> <small>${esc(msg.created_at||'Time unavailable')}</small><p>${esc(msg.body)}</p></div>`);
            after=msg.id;
          }
          if(follow)log.scrollTop=log.scrollHeight;
          if(after>read && !document.hidden){
            await api(path+'/read',{method:'POST',body:{id:after}});
            read=after;
            if(!data.more)b.textContent='Conversation (0)';
          }
          state.textContent=after?'':'No messages yet.';
          if(data.more)delay=100;
        }catch(err){state.textContent=err.message; if([401,403,404].includes(err.status))delay=0;}
        finally{running=false;if(box.isConnected&&delay)timer=setTimeout(poll,delay);}
      }
      compose.onsubmit=async e=>{
        e.preventDefault();
        const send=compose.querySelector('button');
        send.disabled=true;
        try{
          await api(path+'/messages',{method:'POST',body:{text:compose.querySelector('textarea').value}});
          compose.reset();await poll();
        }catch(err){toast(err.message,'err');}finally{send.disabled=false;}
      };
      return poll();
    }
    if(!confirm(action+' request '+card.dataset.ref+'?'))return;
    const reason=['delete','reject'].includes(action)?prompt('Reason (minimum three characters)'):'';
    if(reason===null)return;
    b.disabled=true;
    try{
      await api(path+(action==='delete'?'':'/'+action),{method:action==='delete'?'DELETE':'POST',body:{reason}});
      await load();
    }catch(err){toast(err.message,'err');b.disabled=false;}
  };
  load();
};
