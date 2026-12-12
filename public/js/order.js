document.addEventListener('bf:ready', async () => {
  const { api, esc, money, tex, timeAgo, toast, State } = BF;
  const params = new URLSearchParams(location.search);
  const ref = params.get('ref');
  const returnedFromCheckout = params.get('payment') === 'returned';
  const root = document.getElementById('root');

  if (!State.user) { BF.requireLogin('Sign in to view this order.'); return; }
  if (!ref) { root.innerHTML = '<div class="notice err">No order reference given.</div>'; return; }

  const path = '/api/orders/'+encodeURIComponent(ref);
  async function show(confirm=false) {
    try {
      let {order:o} = await api(path);
      if (confirm && o.hosted_provider==='stripe' && o.status==='awaiting_payment') {
        const r=await api(path+'/stripe-checkout',{method:'POST',body:{confirmOnly:true}});
        if (r.order) o=r.order;
      }
      const pending=o.status==='awaiting_payment' && o.hosted_provider==='stripe';
      const closed=o.project && o.project.payment_deadline<=Date.now();
      root.innerHTML=`<section class="panel"><h1>Order ${esc(ref)}</h1>
        <p>${esc(o.method)} &middot; ${esc(o.currency || 'Currency unknown')} ${(o.total_cents/100).toFixed(2)}</p>
        <p role="status">Payment ${esc(o.payment_status)} ${o.adjustment==='none'?'':esc(o.adjustment)} &middot; Delivery ${esc(o.fulfillment_status)}</p>
        ${o.project?'<p>Project '+esc(o.project.state.replaceAll('_',' '))+' · '+(closed && pending?'Payment window closed. Contact support.':'Payment deadline '+new Date(o.project.payment_deadline).toLocaleString())+'</p>':''}
        ${o.items.map(i=>'<p>'+esc(i.title)+'</p>').join('')}
        ${pending ? '<button class="btn emerald" id="start">Open Stripe checkout</button> <button class="btn" id="refresh">Check payment</button>' : ''}
        ${o.payment_provider==='manual'?'<p>Historical record. Contact support privately for unresolved payments.</p>':''}
        <a class="btn" href="${o.order_type==='custom'?'/custom.html#mine':'/account.html#library'}">View purchases</a></section>`;
      if (pending) {
        document.getElementById('start').hidden=!!closed;
        if (o.order_type==='plugin' && (!o.payment_attempt || ['failed','expired'].includes(o.payment_attempt))) {
          const cancel=document.createElement('button');
          cancel.className='btn'; cancel.textContent='Cancel order';
          cancel.onclick=async()=>{try{await api(path+'/cancel',{method:'POST',body:{}});await show();}catch(e){toast(e.message,'err');}};
          root.querySelector('section').append(cancel);
        }
        document.getElementById('refresh').onclick=()=>show(true);
        document.getElementById('start').onclick=async e=>{
          const b=e.currentTarget; b.disabled=true;
          try {
            await BF.openStripe(ref);
          } catch(err){toast(err.message,'err'); b.disabled=false;}
        };
      }
    } catch(e){root.innerHTML='<p class="notice err">'+esc(e.message)+'</p><a class="btn" href="?ref='+encodeURIComponent(ref)+'">Reload</a>';}
  }
  await show(returnedFromCheckout);
});
