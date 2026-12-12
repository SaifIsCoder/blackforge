/* BlockForge - shared front-end runtime */
(function () {
  'use strict';

  /* ---------------- api ---------------- */
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
    return data;
  }

  /* ---------------- helpers ---------------- */
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  let SYM = '$';
  const money = (cents) => SYM + (Number(cents || 0) / 100).toFixed(2);

  function timeAgo(iso) {
    if (!iso) return '';
    const then = new Date(String(iso).replace(' ', 'T') + (String(iso).endsWith('Z') ? '' : 'Z'));
    const s = Math.max(1, Math.floor((Date.now() - then.getTime()) / 1000));
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60); if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60); if (h < 24) return h + 'h ago';
    const d = Math.floor(h / 24); if (d < 30) return d + 'd ago';
    return then.toLocaleDateString();
  }

  const tex = (name) => `/assets/tex/${/^[a-z0-9_-]+$/i.test(name||'') ? name : 'stone'}.svg`;

  /* ---------------- pixel avatars ---------------- */
  const FACES = {
    steve: { map: ['hhhhhhhh', 'hhhhhhhh', 'hssssssh', 'seessees', 'ssssssss', 'ssmmmmss', 'ssssssss', 'ssssssss'],
      pal: { h: '#3b2a1c', s: '#c08c62', e: '#3f3fa8', m: '#8a5a44' } },
    alex: { map: ['hhhhhhhh', 'hhhhhhhh', 'hssssssh', 'seessees', 'ssssssss', 'ssmmmmss', 'ssssssss', 'sshhhhss'],
      pal: { h: '#c96f2e', s: '#f0c0a0', e: '#3c8a3c', m: '#a86a52' } },
    creeper: { map: ['gggggggg', 'gbbggbbg', 'gbbggbbg', 'gggbbggg', 'ggbbbbgg', 'ggbbbbgg', 'ggbggbgg', 'gggggggg'],
      pal: { g: '#5b9c3c', b: '#0e2410' } },
    enderman: { map: ['kkkkkkkk', 'kkkkkkkk', 'kkkkkkkk', 'kppkkppk', 'kppkkppk', 'kkkkkkkk', 'kkkkkkkk', 'kkkkkkkk'],
      pal: { k: '#141420', p: '#d17ff0' } },
    zombie: { map: ['hhhhhhhh', 'hhhhhhhh', 'ssssssss', 'seessees', 'ssssssss', 'ssmmmmss', 'ssssssss', 'ssssssss'],
      pal: { h: '#2c4a2c', s: '#4d9155', e: '#12281a', m: '#2b4a2f' } },
    skeleton: { map: ['ssssssss', 'ssssssss', 'ssssssss', 'seessees', 'ssssssss', 'ssmmmmss', 'ssssssss', 'ssssssss'],
      pal: { s: '#d8d8d2', e: '#141414', m: '#3a3a3a' } },
  };
  const faceCache = {};
  function avatarUrl(skin) {
    const key = Object.hasOwn(FACES,skin) ? skin : 'steve';
    if (faceCache[key]) return faceCache[key];
    const { map, pal } = FACES[key];
    let rects = '';
    map.forEach((row, y) => {
      row.split('').forEach((c, x) => {
        const fill = pal[c] || pal[Object.keys(pal)[0]];
        rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${fill}"/>`;
      });
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 8 8" shape-rendering="crispEdges">${rects}</svg>`;
    faceCache[key] = 'data:image/svg+xml,' + encodeURIComponent(svg);
    return faceCache[key];
  }
  const avatar = (skin, cls = '') =>
    `<span class="avatar ${cls}" style="background-image:url('${avatarUrl(skin)}')" role="img" aria-label="player head"></span>`;

  /* ---------------- hearts (rating out of 5) ---------------- */
  const HEART_FULL = "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" shape-rendering="crispEdges"><path fill="#000" d="M1 1h3v1h1V1h3v1h1v4h-1v1h-1v1h-1v1H4V8H3V7H2V6H1V2h0z"/><path fill="#e03030" d="M1 2h3v1h1V2h3v3h-1v1h-1v1H5v1H4V7H3V6H2V5H1V2z"/><path fill="#ff8080" d="M2 3h1v1H2zM5 3h1v1H5z"/></svg>`);
  const HEART_EMPTY = "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" shape-rendering="crispEdges"><path fill="#000" d="M1 1h3v1h1V1h3v1h1v4h-1v1h-1v1h-1v1H4V8H3V7H2V6H1V2h0z"/><path fill="#3b3b42" d="M1 2h3v1h1V2h3v3h-1v1h-1v1H5v1H4V7H3V6H2V5H1V2z"/></svg>`);
  function hearts(rating) {
    let out = '<span class="hearts" role="img" aria-label="' + (Math.round(rating * 10) / 10) + ' out of 5">';
    for (let i = 1; i <= 5; i++) {
      out += `<img class="heart" src="${rating >= i - 0.5 ? HEART_FULL : HEART_EMPTY}" alt="">`;
    }
    return out + '</span>';
  }

  /* ---------------- toasts ---------------- */
  function toast(msg, kind = 'ok') {
    let host = document.getElementById('toasts');
    if (!host) {
      host = document.createElement('div');
      host.id = 'toasts';
      document.body.appendChild(host);
    }
    const el = document.createElement('div');
    el.className = 'toast ' + (kind === 'ok' ? '' : kind);
    el.innerHTML = `<span class="bar"></span><span>${esc(msg)}</span>`;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; }, 4200);
    setTimeout(() => el.remove(), 4600);
  }

  /* ---------------- modal ---------------- */
  function modal(html, opts = {}) {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal panel">${html}</div>`;
    back.addEventListener('mousedown', (e) => { if (e.target === back && !opts.sticky) close(); });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape' && !opts.sticky) close(); }
    document.addEventListener('keydown', onKey);
    document.body.appendChild(back);
    back.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    return { el: back, close };
  }

  function confirmBox(title, body, confirmLabel = 'Confirm') {
    return new Promise((resolve) => {
      const m = modal(`
        <h3>${esc(title)}</h3>
        <p class="muted">${esc(body)}</p>
        <div class="row" style="margin-top:18px;justify-content:flex-end">
          <button class="btn ghost sm" data-no>Cancel</button>
          <button class="btn red sm" data-yes>${esc(confirmLabel)}</button>
        </div>`);
      m.el.querySelector('[data-no]').onclick = () => { m.close(); resolve(false); };
      m.el.querySelector('[data-yes]').onclick = () => { m.close(); resolve(true); };
    });
  }

  /* ---------------- session ---------------- */
  const State = { user: null, admin: null, cart: 0, unread: 0, owned: 0, config: null };

  async function loadSession() {
    try {
      const me = await api('/api/auth/me');
      State.user = me.user;
      State.admin = me.admin;
      State.cart = me.cart_count || 0;
      State.unread = me.unread || 0;
      State.owned = me.owned || 0;
    } catch { State.user = null; }
    return State;
  }

  async function loadConfig() {
    if (State.config) return State.config;
    try {
      State.config = await api('/api/config');
      SYM = esc(State.config.currency_symbol || '$');
    } catch { State.config = { site_name: 'BlockForge', currency_symbol: '$' }; }
    return State.config;
  }

  /* ---------------- chrome ---------------- */
  const NAV = [
    { href: '/', label: 'Home', icon: 'grass_top' },
    { href: '/plugins.html', label: 'Plugins', icon: 'diamond' },
    { href: '/sales.html', label: 'Sales', icon: 'gold' },
    { href: '/community.html', label: 'Community', icon: 'emerald' },
    { href: '/custom.html', label: 'Custom', icon: 'redstone' },
    { href: '/cart.html', label: 'Cart', icon: 'oak', badge: 'cart' },
    { href: '/account.html', label: 'Account', icon: 'lapis', badge: 'unread' },
  ];

  function mountChrome() {
    const here = location.pathname.replace(/index\.html$/, '') || '/';
    const head = document.getElementById('site-header');
    if (head) {
      head.innerHTML = `
        <header class="topbar">
          <div class="wrap topbar-inner">
            <a class="brand" href="/">
              <span class="mark"></span>
              <span>
                <span class="name"><span data-site-name>BlockForge</span></span>
                <span class="sub"><span data-site-tagline></span></span>
              </span>
            </a>
            <span class="grow"></span>
            <button class="btn ghost sm nav-toggle" id="navToggle" aria-controls="hotbar" aria-expanded="false">Menu</button>
            <nav class="hotbar" id="hotbar" aria-label="Main">
              ${NAV.map((n) => {
                const active = here === n.href || (n.href !== '/' && here.startsWith(n.href.replace('.html', '')));
                return `<a href="${n.href}" class="${active ? 'active' : ''}">
                  <img src="${tex(n.icon)}" alt="">${n.label}
                </a>`;
              }).join('')}
            </nav>
          </div>
        </header>
        <div class="grass-strip" aria-hidden="true"></div>`;
      const t = document.getElementById('navToggle');
      if (t) t.onclick = () => {
        const bar = document.getElementById('hotbar');
        bar.classList.toggle('open');
        t.setAttribute('aria-expanded', bar.classList.contains('open'));
      };
    }

    const foot = document.getElementById('site-footer');
    if (foot) {
      foot.innerHTML = `
        <footer class="site-foot">
          <div class="wrap">
            <div class="foot-cols">
              <div>
                <h4 class="pixel"><span data-site-name>BlockForge</span></h4>
                <p><span data-site-tagline></span></p>
                <p class="muted" style="font-size:14px">Hosted payments and automatic library access.</p>
              </div>
              <div>
                <h4 class="pixel">Shop</h4>
                <ul>
                  <li><a href="/plugins.html">All plugins</a></li>
                  <li><a href="/sales.html">On sale</a></li>
                  <li><a href="/custom.html">Custom work</a></li>
                  <li><a href="/cart.html">Your cart</a></li>
                </ul>
              </div>
              <div>
                <h4 class="pixel">Community</h4>
                <ul>
                  <li><a href="/community.html">Forum</a></li>
                  <li><a href="/community.html?channel=script-help">Plugin help</a></li>
                  <li><a href="/community.html?channel=showcase">Showcase</a></li>
                  <li><a href="/community.html?channel=bug-reports">Bug reports</a></li>
                </ul>
              </div>
              <div>
                <h4 class="pixel">Account</h4>
                <ul>
                  <li><a href="/account.html">Sign in</a></li>
                  <li><a href="/account.html#library">Your library</a></li>
                  <li><a href="/account.html#orders">Orders</a></li>
                  <li><a href="/faq.html">How buying works</a></li>
                </ul>
              </div>
            </div>
            <hr class="mc">
            <div class="spread" style="font-size:14px">
              <span>&copy; ${new Date().getFullYear()} <span data-site-name>BlockForge</span>. Not affiliated with Mojang or Microsoft.</span>
              <span>Built for server owners who would rather not write Java at 2am.</span>
            </div>
          </div>
        </footer>`;
    }
  }

  // Keep links, keyboard focus and mobile menu state intact across session updates.
  function renderChrome() {
    for (const { href, badge } of NAV) {
      if (!badge) continue;
      const link = document.querySelector(`#hotbar a[href="${href}"]`);
      if (!link) continue;
      const count = State[badge];
      let marker = link.querySelector('.badge');
      if (!count) {
        marker?.remove();
        continue;
      }
      if (!marker) {
        marker = document.createElement('span');
        marker.className = 'badge';
        link.append(marker);
      }
      marker.textContent = count > 99 ? '99+' : count;
    }
  }

  /* ---------------- sign-in gate ---------------- */
  function requireLogin(message) {
    toast(message || 'Sign in first.', 'err');
    const back = encodeURIComponent(location.pathname + location.search);
    setTimeout(() => { location.href = '/account.html?next=' + back; }, 700);
  }

  const orderUrl = ref => '/order.html?ref='+encodeURIComponent(ref);
  async function openStripe(ref) {
    const result=await api('/api/orders/'+encodeURIComponent(ref)+'/stripe-checkout',{method:'POST',body:{}});
    location.assign(result.url || orderUrl(ref));
  }

  async function addToCart(slug, btn) {
    if (!State.user) return requireLogin('Create an account to start a cart.');
    if (btn) { btn.disabled = true; btn.dataset.old = btn.textContent; btn.textContent = 'Adding'; }
    try {
      const c = await api('/api/cart?compact=1', { method: 'POST', body: { slug } });
      State.cart = c.count;
      renderChrome();
      toast('Added to cart.');
      if (btn) btn.outerHTML='<a class="btn sm ghost" href="/cart.html">Go to cart</a>';
      return c;
    } catch (e) {
      if(e.data?.pending_ref) return location.assign(orderUrl(e.data.pending_ref));
      toast(e.message, 'err');
      if (btn) { btn.disabled = false; btn.textContent = btn.dataset.old || 'Add to cart'; }
    }
  }

  /* ---------------- item card ---------------- */
  function priceHtml(s) {
    if (s.on_sale) return `<span class="price"><span class="was">${money(s.price_cents)}</span>${money(s.price_now)}</span>`;
    return `<span class="price">${money(s.price_cents)}</span>`;
  }

  function scriptCard(s) {
    const legendary = s.rarity === 'legendary' || s.rarity === 'epic';
    return `
      <article class="card ${s.featured ? 'featured' : ''} ${s.on_sale ? 'sale' : ''}" data-off="-${s.discount_pct}%">
        ${s.images?.length ? `<a href="/plugin.html?s=${encodeURIComponent(s.slug)}"><img class="plugin-cover" loading="lazy" src="/api/media/${s.images[0].id}" alt="${esc(s.images[0].alt)}"></a>` : ''}
        <div class="card-head">
          <span class="slot ${legendary ? 'glint' : ''}"><img src="${tex(s.icon)}" alt=""></span>
          <div style="min-width:0">
            <a class="title" href="/plugin.html?s=${encodeURIComponent(s.slug)}">${esc(s.title)}</a>
            <span class="rarity-badge rarity-${s.rarity}">${s.rarity.toUpperCase()}</span>
          </div>
        </div>
        <div class="card-body">
          <p class="tagline">${esc(s.tagline)}</p>
          <div class="row tight" style="margin:10px 0 4px">
            ${hearts(s.rating)}
            <span class="rating-line">${s.review_count ? s.rating + ' (' + s.review_count + ')' : 'No reviews yet'}</span>
          </div>
          <div class="rating-line">${esc(s.platform)} &middot; MC ${esc(s.mc_versions)}</div>
        </div>
        <div class="card-foot spread">
          ${priceHtml(s)}
          ${s.owned
            ? `<a class="btn sm ghost" href="/account.html#library">In library</a>`
            : s.locked_for_you ? '<span class="pill red">Restricted</span>'
            : s.pending_ref ? `<a class="btn gold sm" href="${orderUrl(s.pending_ref)}">Resume payment</a>`
            : s.in_cart ? '<a class="btn sm ghost" href="/cart.html">Go to cart</a>'
            : !s.price_now ? '<span class="pill grey">By grant</span>'
            : `<button class="btn emerald sm" data-add="${esc(s.slug)}">Add to cart</button>`}
        </div>
      </article>`;
  }

  function wireCards(root = document) {
    root.querySelectorAll('[data-add]').forEach((b) => {
      if (b.dataset.wired) return;
      b.dataset.wired = '1';
      b.addEventListener('click', () => addToCart(b.dataset.add, b));
    });
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    await Promise.all([
      loadConfig().then(cfg => {
        const name = cfg.site_name || 'BlockForge';
        document.querySelectorAll('[data-site-name]').forEach(el => el.textContent = name);
        document.querySelectorAll('[data-site-tagline]').forEach(el => el.textContent = cfg.site_tagline || '');
        document.title = document.title.replace('%SITE%', () => name);
      }),
      loadSession().then(renderChrome),
    ]);
    document.dispatchEvent(new CustomEvent('bf:ready', { detail: State }));
  }

  window.BF = {
    api, esc, money, timeAgo, tex, avatar, avatarUrl, hearts, toast, modal, confirmBox,
    State, loadSession, loadConfig, renderChrome, requireLogin, addToCart, orderUrl, openStripe,
    scriptCard, wireCards, priceHtml, boot,
    get sym() { return SYM; },
  };

  // Returning from hosted checkout can restore disabled controls and stale ownership.
  window.addEventListener('pageshow',event=>{
    if(event.persisted && ['/cart.html','/order.html','/plugins.html','/plugin.html','/scripts.html','/script.html','/sales.html'].includes(location.pathname)) location.reload();
  });

  // Storefront pages load this script after the header and footer containers.
  mountChrome();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
