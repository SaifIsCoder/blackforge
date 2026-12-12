document.addEventListener('bf:ready', async () => {
  const { api, esc, money, tex, toast, State, renderChrome } = BF;
  const root = document.getElementById('root');

  if (!State.user) {
    root.innerHTML = `
      <div class="panel empty">
        <span class="slot"><img src="/assets/tex/oak.svg" alt=""></span>
        <h2>Your cart lives in your account</h2>
        <p class="muted">Sign in or create an account, and your cart follows you between devices.</p>
        <div class="row" style="justify-content:center;margin-top:16px">
          <a class="btn emerald" href="/account.html?next=%2Fcart.html">Sign in / register</a>
          <a class="btn ghost" href="/plugins.html">Keep browsing</a>
        </div>
      </div>`;
    return;
  }

  const methods=api('/api/payment-methods').then(r=>r.methods).catch(()=>[]);
  async function load(saved) {
    let cart,available;
    try { [cart,available]=await Promise.all([saved || api('/api/cart?compact=1'),methods]); }
    catch (e) { root.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; return; }
    const provider=available.some(m=>m.id==='stripe');
    const conflict=!cart.resume_ref && cart.items.some(item=>item.pending_ref);
    const label=!provider?'Checkout unavailable':conflict?'Review saved orders':
      cart.resume_ref?'Resume payment':'Continue to Stripe';

    State.cart = cart.count;
    renderChrome();

    if (!cart.count) {
      root.innerHTML = `
        <div class="panel empty">
          <span class="slot"><img src="/assets/tex/oak.svg" alt=""></span>
          <h2>Your cart is empty</h2>
          <p class="muted">Started checkout already? <a href="/account.html#orders">View saved orders</a></p>
          <a class="btn emerald" href="/plugins.html" style="margin-top:14px">Browse the shop</a>
        </div>`;
      return;
    }

    root.innerHTML = `
      <h1>Your cart</h1>
      <div class="cart-grid">
        <section class="panel">
          <h2 class="panel-title">${cart.count} item${cart.count === 1 ? '' : 's'}</h2>
          ${cart.items.map((s) => `
            <div class="chest-row">
              <span class="slot"><img src="${tex(s.icon)}" alt=""></span>
              <div class="grow" style="min-width:0">
                <a class="title" href="/plugin.html?s=${encodeURIComponent(s.slug)}" style="font-family:var(--font-pixel);font-size:18px;display:block;margin-bottom:6px">${esc(s.title)}</a>
                <span class="rating-line">${esc(s.platform)} &middot; v${esc(s.version)}</span>
                ${s.pending_ref?`<p><a href="${BF.orderUrl(s.pending_ref)}">View order ${esc(s.pending_ref)}</a></p>`:''}
              </div>
              <div class="center">
                ${s.on_sale
                  ? `<div class="price" style="font-size:19px"><span class="was" style="font-size:13px">${money(s.price_cents)}</span>${money(s.price_now)}</div>`
                  : `<div class="price" style="font-size:19px">${money(s.price_now)}</div>`}
              </div>
              <button class="btn red sm" data-rm="${s.id}" title="Remove">X</button>
            </div>`).join('')}
          <div class="row" style="margin-top:14px">
            <a class="btn ghost sm" href="/plugins.html">Add more</a>
            <button class="btn sm" id="clear">Empty cart</button>
          </div>
        </section>

        <aside class="stack">
          <div class="panel">
            <h2 class="panel-title">Total</h2>
            <ul class="totals">
              <li><span class="muted">Subtotal</span><span>${money(cart.subtotal)}</span></li>
              ${cart.savings ? `<li><span class="muted">Sale savings</span><span style="color:var(--emerald-hi)">-${money(cart.savings)}</span></li>` : ''}
              <li style="border:0;padding-top:14px"><b class="pixel" style="font-size:18px">TO PAY</b><span class="price">${money(cart.total)}</span></li>
            </ul>
          </div>

          <div class="panel">
            <button class="btn emerald block lg" id="pay" ${provider && !conflict && cart.total>=50 && cart.items.every(i=>i.price_now>0) ? '' : 'disabled'}>${label}</button>
            <p class="muted">${conflict?'Some items belong to a different saved order. Open it above or remove those items to pay for the rest.':cart.total<50 || cart.items.some(i=>!i.price_now) ? 'Checkout requires at least $0.50. Free items require an account grant.' : 'Hosted checkout. Access follows payment confirmation.'}</p>
          </div>
        </aside>
      </div>`;

    root.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = async () => {
        try { const updated=await api('/api/cart/' + b.dataset.rm+'?compact=1', { method: 'DELETE' }); toast('Removed.'); load(updated); }
        catch (e) { toast(e.message, 'err'); }
      };
    });

    document.getElementById('clear').onclick = async () => {
      if (!(await BF.confirmBox('Empty your cart?', 'Everything in the cart will be removed.', 'Empty it'))) return;
      try {await load(await api('/api/cart?compact=1', { method: 'DELETE' }));} catch(err){toast(err.message,'err');}
    };

    const pay=document.getElementById('pay');
    if(conflict){
      pay.outerHTML='<a class="btn gold block" href="/account.html#orders">Review saved orders</a>';
      return;
    }
    const key = crypto.randomUUID();
    pay.onclick = async (e) => {
      const btn = e.currentTarget;
      const controls=root.querySelectorAll('button');
      controls.forEach(b=>b.disabled=true);
      btn.textContent = cart.resume_ref?'Resuming payment…':'Creating order…';
      let ref;
      try {
        const lines=cart.items.map(i=>({id:i.id,price:i.price_now}));
        const r = await api('/api/checkout', { method:'POST', body:{method:'stripe',key,lines} });
        ref=r.order.ref;
        btn.textContent='Opening Stripe…';
        await BF.openStripe(ref);
      } catch (err) {
        toast(err.message, 'err');
        if (ref || err.data?.pending_ref) {
          if (!ref) controls.forEach(b=>b.disabled=false);
          btn.outerHTML=`<a class="btn gold block" href="${BF.orderUrl(ref || err.data.pending_ref)}">Open saved order</a>`;
          return;
        }
        if(err.status===409) return load();
        controls.forEach(b=>b.disabled=false);
        btn.textContent = label;
      }
    };
  }

  load();
});
