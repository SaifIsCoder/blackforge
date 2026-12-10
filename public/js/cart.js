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
          <a class="btn ghost" href="/scripts.html">Keep browsing</a>
        </div>
      </div>`;
    return;
  }

  let methods = [];
  try { ({ methods } = await api('/api/payment-methods')); } catch {}
  let chosen = methods[0] ? methods[0].id : '';
  const provider = methods.length === 1 ? { stripe: 'Stripe', safepay: 'Safepay' }[chosen] : null;
  const payLabel = (total) => provider ? 'Continue to ' + provider : 'Pay ' + money(total);

  async function load() {
    let cart;
    try { cart = await api('/api/cart'); }
    catch (e) { root.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; return; }

    State.cart = cart.count;
    renderChrome();

    if (!cart.count) {
      root.innerHTML = `
        <div class="panel empty">
          <span class="slot"><img src="/assets/tex/oak.svg" alt=""></span>
          <h2>Your cart is empty</h2>
          <p class="muted">Nothing in the chest yet.</p>
          <a class="btn emerald" href="/scripts.html" style="margin-top:14px">Browse the shop</a>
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
                <a class="title" href="/script.html?s=${encodeURIComponent(s.slug)}" style="font-family:var(--font-pixel);font-size:18px;display:block;margin-bottom:6px">${esc(s.title)}</a>
                <span class="rating-line">${esc(s.platform)} &middot; v${esc(s.version)}</span>
              </div>
              <div class="center">
                ${s.on_sale
                  ? `<div class="price" style="font-size:19px"><span class="was" style="font-size:13px">${money(s.price_cents)}</span>${money(s.price_now)}</div>`
                  : `<div class="price" style="font-size:19px">${money(s.price_now)}</div>`}
              </div>
              <button class="btn red sm" data-rm="${s.id}" title="Remove">X</button>
            </div>`).join('')}
          <div class="row" style="margin-top:14px">
            <a class="btn ghost sm" href="/scripts.html">Add more</a>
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
            <h2 class="panel-title">Pay with</h2>
            <div id="methods">
              ${methods.map((m) => `
                <label class="pay-option ${m.id === chosen ? 'sel' : ''}" data-m="${esc(m.id)}">
                  <input type="radio" name="pm" value="${esc(m.id)}" ${m.id === chosen ? 'checked' : ''}>
                  <span class="slot sm"><img src="${tex(m.icon)}" alt=""></span>
                  <span class="grow">${esc(m.label)}</span>
                </label>`).join('')}
            </div>
            <button class="btn emerald block lg" id="pay" style="margin-top:14px">${payLabel(cart.total)}</button>
            <p class="muted center" style="margin:12px 0 0;font-size:14.5px">
              ${provider ? `Use ${provider}’s test checkout. Your downloads unlock once payment is confirmed.`
                : 'We generate your payment details on the next screen. Nothing is charged automatically and no card details are ever entered here.'}
            </p>
          </div>

          ${provider ? '' : `<div class="panel">
            <h3 class="panel-title">After you pay</h3>
            <ol class="muted" style="margin:0;padding-left:22px;font-size:15.5px">
              <li>Send the exact total using your order reference.</li>
              <li>Press <b>I have paid</b> on the order screen.</li>
              <li>Every admin is alerted by email and WhatsApp.</li>
              <li>Your files unlock within ${(State.config || {}).payment_window_hours || 24} hours.</li>
            </ol>
          </div>`}
        </aside>
      </div>`;

    root.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = async () => {
        try { await api('/api/cart/' + b.dataset.rm, { method: 'DELETE' }); toast('Removed.'); load(); }
        catch (e) { toast(e.message, 'err'); }
      };
    });

    document.getElementById('clear').onclick = async () => {
      if (!(await BF.confirmBox('Empty your cart?', 'Everything in the cart will be removed.', 'Empty it'))) return;
      await api('/api/cart', { method: 'DELETE' });
      load();
    };

    root.querySelectorAll('.pay-option').forEach((el) => {
      el.onclick = () => {
        chosen = el.dataset.m;
        root.querySelectorAll('.pay-option').forEach((x) => x.classList.toggle('sel', x === el));
      };
    });

    document.getElementById('pay').onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Creating order';
      try {
        const r = await api('/api/checkout', { method: 'POST', body: { method: chosen } });
        location.href = '/order.html?ref=' + encodeURIComponent(r.order.ref);
      } catch (err) {
        toast(err.message, 'err');
        btn.disabled = false;
        btn.textContent = payLabel(cart.total);
      }
    };
  }

  load();
});
