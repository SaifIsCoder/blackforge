document.addEventListener('bf:ready', async () => {
  const { api, esc, money, tex, avatar, hearts, timeAgo, toast, State, loadSession, renderChrome } = BF;
  const root = document.getElementById('root');
  const target = URL.parse(new URLSearchParams(location.search).get('next') || '/account.html', location.origin);
  const nextUrl = target?.origin === location.origin && ['http:', 'https:'].includes(target.protocol)
    && !target.username && !target.password ? target.href : '/account.html';

  /* ---------------- signed out: login + register ---------------- */
  function renderAuth() {
    root.innerHTML = `
      <div class="section-head"><div>
        <span class="kicker">Your account</span>
        <h1 style="margin:0">Sign in, or make an account</h1>
        <p class="muted" style="margin:8px 0 0">Your purchases, downloads and cart all live here.</p>
      </div></div>

      <div class="auth-grid">
        <form class="panel" id="loginForm">
          <h2 class="panel-title">Sign in</h2>
          <div class="field"><span class="label">Username or email</span>
            <input type="text" id="li" autocomplete="username" required></div>
          <div class="field"><span class="label">Password</span>
            <input type="password" id="lp" autocomplete="current-password" required></div>
          <button class="btn emerald block lg" type="submit">Sign in</button>
        </form>

        <form class="panel" id="regForm">
          <h2 class="panel-title">New here</h2>
          <div class="field"><span class="label">Username (3-16 characters)</span>
            <input type="text" id="ru" maxlength="16" autocomplete="username" required></div>
          <div class="field"><span class="label">Email</span>
            <input type="email" id="re" autocomplete="email" required></div>
          <div class="field"><span class="label">Password (8+ characters)</span>
            <input type="password" id="rp" autocomplete="new-password" required></div>
          <button class="btn lapis block lg" type="submit">Create account</button>
          <p class="muted" style="margin:14px 0 0;font-size:14.5px">We only ever email you about your own orders.</p>
        </form>
      </div>

      <div class="panel tex" style="margin-top:24px">
        <div class="row" style="gap:18px;align-items:flex-start">
          <span class="slot"><img src="/assets/tex/emerald.svg" alt=""></span>
          <div class="grow">
            <h3 style="margin:0 0 8px">What an account gets you</h3>
            <p class="muted" style="margin:0">A cart that follows you between devices, a permanent library of everything you have bought, re-downloads whenever a server dies, and the ability to review the plugins you own.</p>
          </div>
        </div>
      </div>`;

    document.getElementById('loginForm').onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      try {
        await api('/api/auth/login', {
          method: 'POST',
          body: { identifier: document.getElementById('li').value, password: document.getElementById('lp').value },
        });
        location.href = nextUrl;
      } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
    };

    document.getElementById('regForm').onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      try {
        await api('/api/auth/register', {
          method: 'POST',
          body: {
            username: document.getElementById('ru').value,
            email: document.getElementById('re').value,
            password: document.getElementById('rp').value,
          },
        });
        location.href = nextUrl;
      } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
    };
  }

  /* ---------------- signed in ---------------- */
  const TABS = [
    { id: 'library', label: 'Library', icon: 'diamond' },
    { id: 'orders', label: 'Orders', icon: 'gold' },
    { id: 'alerts', label: 'Alerts', icon: 'redstone' },
    { id: 'profile', label: 'Profile', icon: 'lapis' },
  ];
  let tab = (location.hash || '#library').slice(1);
  if (!TABS.some((t) => t.id === tab)) tab = 'library';

  function shell(inner) {
    const u = State.user;
    root.innerHTML = `
      <div class="panel" style="margin-bottom:20px">
        <div class="row" style="gap:18px">
          ${avatar(u.skin, 'lg')}
          <div class="grow" style="min-width:0">
            <h1 style="margin:0 0 6px">${esc(u.username)}</h1>
            <div class="muted" style="font-size:15.5px">${esc(u.email)} &middot; member since ${esc(new Date(u.created_at.replace(' ', 'T') + 'Z').toLocaleDateString())}</div>
            ${u.bio ? `<div style="margin-top:6px">${esc(u.bio)}</div>` : ''}
          </div>
          <div class="row tight">
            <span class="pill green">${State.owned} plugin${State.owned === 1 ? '' : 's'} owned</span>
            <button class="btn sm red" id="logout">Sign out</button>
          </div>
        </div>
      </div>

      <div class="tabs">
        ${TABS.map((t) => `<button data-tab="${t.id}" class="${t.id === tab ? 'active' : ''}">${t.label}</button>`).join('')}
      </div>
      <div id="panelArea">${inner}</div>`;

    document.getElementById('logout').onclick = async () => {
      await api('/api/auth/logout', { method: 'POST' });
      location.href = '/';
    };
    root.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = () => { tab = b.dataset.tab; location.hash = tab; render(); };
    });
  }

  async function viewLibrary() {
    const { items } = await api('/api/library');
    if (!items.length) {
      return `<div class="panel empty">
        <span class="slot"><img src="/assets/tex/oak.svg" alt=""></span>
        <h3>Your library is empty</h3>
        <p>Anything you buy lands here permanently.</p>
        <a class="btn emerald" href="/plugins.html" style="margin-top:12px">Browse the shop</a></div>`;
    }
    return `<div class="panel">
      <h2 class="panel-title">${items.length} plugin${items.length === 1 ? '' : 's'} you own</h2>
      ${items.map((s) => `
        <div class="lib-row">
          <span class="slot"><img src="${tex(s.icon)}" alt=""></span>
          <div class="grow" style="min-width:0">
            <a href="/plugin.html?s=${encodeURIComponent(s.slug)}" style="font-family:var(--font-pixel);font-size:18px;display:block;margin-bottom:6px">${esc(s.title)}</a>
            <span class="rating-line">v${esc(s.version)} &middot; ${esc(s.platform)} &middot; added ${esc(timeAgo(s.granted_at))}${s.source === 'grant' ? ' &middot; granted by an admin' : ''}</span>
          </div>
          ${s.locked
            ? `<span class="pill red">ACCESS RESTRICTED</span>`
            : `<a class="btn emerald sm" href="/api/download/${encodeURIComponent(s.slug)}">Download</a>`}
          ${!s.reviewed && !s.locked ? `<button class="btn sm ghost" data-review="${esc(s.slug)}">Review</button>` : ''}
        </div>`).join('')}
      <p class="muted" style="margin:14px 0 0;font-size:14.5px">For a payment restriction or administrator lock, contact support privately.</p>
    </div>`;
  }

  async function viewOrders() {
    const { orders } = await api('/api/orders');
    if (!orders.length) {
      return `<div class="panel empty"><span class="slot"><img src="/assets/tex/gold.svg" alt=""></span>
        <h3>No orders yet</h3><a class="btn emerald" href="/plugins.html" style="margin-top:12px">Browse the shop</a></div>`;
    }
    const P = { awaiting_payment: ['gold', 'AWAITING PAYMENT'], awaiting_verification: ['blue', 'BEING CHECKED'], paid: ['green', 'UNLOCKED'], rejected: ['red', 'NEEDS ATTENTION'], cancelled: ['grey', 'CANCELLED'] };
    return `<div class="panel scroll-x">
      <a class="btn sm" href="/custom.html#mine">Custom requests</a><h2 class="panel-title">Your orders</h2>
      <table class="mc">
        <thead><tr><th>Reference</th><th>Items</th><th>Total</th><th>Status</th><th>Placed</th><th></th></tr></thead>
        <tbody>
          ${orders.map((o) => {
            const p = P[o.status] || P.awaiting_payment;
            return `<tr>
              <td><b>${esc(o.ref)}</b></td>
              <td>${o.items.map((i) => esc(i.title)).join('<br>')}</td>
              <td class="nowrap">${esc(o.currency||'Unknown')} ${(o.total_cents/100).toFixed(2)}</td>
              <td><span class="pill ${p[0]}">${esc(o.adjustment==='none'?o.payment_status:o.adjustment)}</span></td>
              <td class="nowrap">${esc(timeAgo(o.created_at))}</td>
              <td><a class="btn sm" href="/order.html?ref=${encodeURIComponent(o.ref)}">Open</a></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  }

  async function viewAlerts() {
    const { notifications } = await api('/api/auth/notifications');
    api('/api/auth/notifications/seen', { method: 'POST' }).then(() => {
      State.unread = 0; renderChrome();
    }).catch(() => {});
    if (!notifications.length) {
      return `<div class="panel empty"><span class="slot"><img src="/assets/tex/redstone.svg" alt=""></span>
        <h3>No alerts</h3><p>Order updates and unlock notices land here.</p></div>`;
    }
    const kindPill = { unlock: 'green', order: 'blue', warn: 'red', custom: 'gold', welcome: 'green', info: 'grey', admin: 'red' };
    return `<div class="panel">
      <h2 class="panel-title">Alerts</h2>
      ${notifications.map((n) => `
        <div class="chat-line">
          <span class="pill ${kindPill[n.kind] || 'grey'}" style="align-self:flex-start">${esc(n.kind.toUpperCase())}</span>
          <div class="chat-body">
            <div class="chat-meta"><b>${esc(n.title)}</b><span class="chat-time">${esc(timeAgo(n.created_at))}</span></div>
            ${n.body ? `<div class="chat-text">${esc(n.body)}</div>` : ''}
            ${n.link ? `<div class="chat-actions"><a href="${esc(n.link)}">Open</a></div>` : ''}
          </div>
        </div>`).join('')}
    </div>`;
  }

  function viewProfile() {
    const u = State.user;
    const skins = ['steve', 'alex', 'creeper', 'enderman', 'zombie', 'skeleton'];
    return `
      <div class="auth-grid">
        <form class="panel" id="profForm">
          <h2 class="panel-title">Your profile</h2>
          <div class="field"><span class="label">Head</span>
            <div class="row tight">${skins.map((s) => `
              <button type="button" class="slot sm skinpick ${s === u.skin ? 'sel' : ''}" data-skin="${s}"
                style="${s === u.skin ? 'box-shadow:0 0 0 3px var(--emerald)' : ''}">
                <img src="${BF.avatarUrl(s)}" alt="${s}"></button>`).join('')}</div>
          </div>
          <div class="field"><span class="label">Short bio (shown in the community)</span>
            <textarea id="bio" maxlength="280" style="min-height:80px">${esc(u.bio)}</textarea></div>
          <button class="btn emerald block" type="submit">Save profile</button>
        </form>

        <form class="panel" id="passForm">
          <h2 class="panel-title">Change password</h2>
          <div class="field"><span class="label">Current password</span><input type="password" id="cp" autocomplete="current-password"></div>
          <div class="field"><span class="label">New password (8+ characters)</span><input type="password" id="np" autocomplete="new-password"></div>
          <button class="btn lapis block" type="submit">Update password</button>
          <hr class="mc">
          <p class="muted" style="margin:0;font-size:14.5px">
            This is a customer account: you can buy plugins, download what you own and post in the community.
            Store settings, pricing and plugin management are not part of a customer account.
          </p>
        </form>
      </div>`;
  }

  async function render() {
    shell('<div class="loader">Loading</div>');
    let html = '';
    try {
      html = tab === 'library' ? await viewLibrary()
        : tab === 'orders' ? await viewOrders()
        : tab === 'alerts' ? await viewAlerts()
        : viewProfile();
    } catch (e) { html = `<div class="notice err">${esc(e.message)}</div>`; }
    document.getElementById('panelArea').innerHTML = html;
    wireTab();
  }

  function wireTab() {
    document.querySelectorAll('[data-review]').forEach((b) => {
      b.onclick = () => {
        const m = BF.modal(`
          <h3>Review this plugin</h3>
          <div class="field"><span class="label">Rating</span>
            <select id="rv"><option value="5">5 - excellent</option><option value="4">4 - good</option>
            <option value="3">3 - fine</option><option value="2">2 - disappointing</option><option value="1">1 - bad</option></select></div>
          <div class="field"><span class="label">Your review</span><textarea id="rb"></textarea></div>
          <div class="row" style="justify-content:flex-end"><button class="btn ghost sm" data-close>Cancel</button>
            <button class="btn emerald sm" id="rs">Post review</button></div>`);
        m.el.querySelector('#rs').onclick = async () => {
          try {
            await api(`/api/plugins/${encodeURIComponent(b.dataset.review)}/reviews`, {
              method: 'POST',
              body: { rating: Number(m.el.querySelector('#rv').value), body: m.el.querySelector('#rb').value },
            });
            m.close(); toast('Thanks for the review.'); render();
          } catch (e) { toast(e.message, 'err'); }
        };
      };
    });

    let pickedSkin = State.user && State.user.skin;
    document.querySelectorAll('.skinpick').forEach((b) => {
      b.onclick = () => {
        pickedSkin = b.dataset.skin;
        document.querySelectorAll('.skinpick').forEach((x) =>
          x.style.boxShadow = x === b ? '0 0 0 3px var(--emerald)' : '');
      };
    });

    const pf = document.getElementById('profForm');
    if (pf) pf.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/auth/me', {
          method: 'PATCH',
          body: { bio: document.getElementById('bio').value, skin: pickedSkin, whatsapp: State.user.whatsapp },
        });
        State.user = r.user;
        toast('Profile saved.');
        render();
      } catch (err) { toast(err.message, 'err'); }
    };

    const qf = document.getElementById('passForm');
    if (qf) qf.onsubmit = async (e) => {
      e.preventDefault();
      const np = document.getElementById('np').value;
      if (!np) return toast('Enter a new password.', 'err');
      try {
        await api('/api/auth/me', {
          method: 'PATCH',
          body: {
            bio: State.user.bio, skin: State.user.skin, whatsapp: State.user.whatsapp,
            current_password: document.getElementById('cp').value, new_password: np,
          },
        });
        toast('Password updated.');
        document.getElementById('cp').value = '';
        document.getElementById('np').value = '';
      } catch (err) { toast(err.message, 'err'); }
    };
  }

  if (!State.user) renderAuth();
  else render();

  window.addEventListener('hashchange', () => {
    const h = (location.hash || '#library').slice(1);
    if (State.user && TABS.some((t) => t.id === h) && h !== tab) { tab = h; render(); }
  });
});
