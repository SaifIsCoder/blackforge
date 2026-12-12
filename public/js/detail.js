document.addEventListener('bf:ready', async () => {
  const { api, esc, money, tex, avatar, hearts, timeAgo, toast, scriptCard, wireCards, addToCart } = BF;
  const slug = new URLSearchParams(location.search).get('s');
  const root = document.getElementById('root');

  if (!slug) { root.innerHTML = '<div class="notice err">No plugin selected.</div>'; return; }

  let s;
  try {
    ({ script: s } = await api('/api/plugins/' + encodeURIComponent(slug)));
  } catch (e) {
    root.innerHTML = `<div class="panel empty">
      <span class="slot"><img src="/assets/tex/bedrock.svg" alt=""></span>
      <h2>${esc(e.message)}</h2><a class="btn emerald" href="/plugins.html">Back to the shop</a></div>`;
    return;
  }

  document.title = `${s.title} - BlockForge`;
  const paras = s.description.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join('');

  root.innerHTML = `
    <nav class="row tight" style="margin-bottom:18px;font-size:14.5px">
      <a href="/plugins.html">Shop</a><span class="muted">/</span>
      <a href="/plugins.html?category=${encodeURIComponent(s.category)}">${esc(s.category)}</a><span class="muted">/</span>
      <span class="muted">${esc(s.title)}</span>
    </nav>

    <div class="detail">
      <div class="stack">
        <section class="panel">
          <div class="row" style="align-items:flex-start;gap:18px">
            <span class="slot lg ${s.rarity === 'legendary' || s.rarity === 'epic' ? 'glint' : ''}"><img src="${tex(s.icon)}" alt=""></span>
            <div class="grow" style="min-width:0">
              <div class="row tight" style="margin-bottom:10px">
                <span class="rarity-badge rarity-${s.rarity}">${s.rarity.toUpperCase()}</span>
                ${s.featured ? '<span class="pill gold">FEATURED</span>' : ''}
                ${s.on_sale ? `<span class="pill red">-${s.discount_pct}% SALE</span>` : ''}
              </div>
              <h1 style="margin:0 0 10px">${esc(s.title)}</h1>
              <p class="lead muted" style="margin:0 0 12px;font-size:18px">${esc(s.tagline)}</p>
              <div class="row tight">
                ${hearts(s.rating)}
                <span class="rating-line">${s.review_count ? `${s.rating} from ${s.review_count} verified buyer${s.review_count === 1 ? '' : 's'}` : 'No reviews yet'}</span>
                <span class="rating-line">&middot; ${s.downloads.toLocaleString()} downloads</span>
              </div>
            </div>
          </div>
        </section>

        <section class="panel">
          ${s.images?.length?`<div class="gallery">${s.images.map(i=>`<a href="/api/media/${i.id}" target="_blank" rel="noopener"><img class="plugin-cover" src="/api/media/${i.id}" alt="${esc(i.alt)}"></a>`).join('')}</div>`:''}
          <h2 class="panel-title">What it does</h2>
          <div class="prose">${paras}</div>
        </section>

        ${s.features.length ? `
        <section class="panel">
          <h2 class="panel-title">Inside the jar</h2>
          <div class="grid two">
            ${s.features.map((f) => `
              <div class="feature">
                <span class="slot sm"><img src="${tex(f.icon)}" alt=""></span>
                <div><h4 style="margin:2px 0 6px">${esc(f.title)}</h4><p class="muted" style="margin:0;font-size:15.5px">${esc(f.body)}</p></div>
              </div>`).join('')}
          </div>
        </section>` : ''}

        ${s.install_notes ? `
        <section class="panel">
          <h2 class="panel-title">Installing it</h2>
          <p class="prose" style="margin:0">${esc(s.install_notes)}</p>
        </section>` : ''}

        <section class="panel" id="reviewsPanel">
          <div class="spread" style="margin-bottom:14px">
            <h2 class="panel-title" style="margin:0">Reviews</h2>
            ${s.can_review ? '<button class="btn sm emerald" id="writeReview">Write a review</button>' : ''}
          </div>
          <div id="reviewList">
            ${s.reviews.length ? s.reviews.map((r) => `
              <div class="chat-line">
                ${avatar(r.skin)}
                <div class="chat-body">
                  <div class="chat-meta">
                    <span class="chat-name">${esc(r.username)}</span>
                    <span class="pill green">VERIFIED BUYER</span>
                    <span class="chat-time">${esc(timeAgo(r.created_at))}</span>
                  </div>
                  <div class="row tight" style="margin-bottom:6px">${hearts(r.rating)}</div>
                  <div class="chat-text">${esc(r.body)}</div>
                </div>
              </div>`).join('')
              : '<p class="muted">No reviews yet. Buyers can leave one from their library.</p>'}
          </div>
        </section>
      </div>

      <aside class="buybox stack">
        <div class="panel">
          <div class="center" style="margin-bottom:16px">
            ${s.on_sale
              ? `<div class="price" style="font-size:32px"><span class="was" style="font-size:18px">${money(s.price_cents)}</span>${money(s.price_now)}</div>
                 <div class="pill red" style="margin-top:10px">You save ${money(s.price_cents - s.price_now)}</div>`
              : `<div class="price" style="font-size:32px">${money(s.price_cents)}</div>`}
            <p class="muted" style="margin:10px 0 0;font-size:14.5px">One-off payment. No subscription.</p>
          </div>
          <div id="buyArea"></div>
          <hr class="mc">
          <ul class="meta-list">
            <li><span>Version</span><b>${esc(s.version)}</b></li>
            <li><span>Platform</span><b>${esc(s.platform)}</b></li>
            <li><span>Minecraft</span><b>${esc(s.mc_versions)}</b></li>
            <li><span>Category</span><b>${esc(s.category)}</b></li>
            <li><span>Updated</span><b>${esc(timeAgo(s.updated_at))}</b></li>
          </ul>
        </div>

        <div class="panel">
          <h3 class="panel-title">What you get</h3>
          <ul class="meta-list">
            <li><span>Full plugin jar</span><b class="rarity-common">yes</b></li>
            <li><span>Config + docs</span><b class="rarity-common">yes</b></li>
            <li><span>Lifetime updates</span><b class="rarity-common">yes</b></li>
            <li><span>Unlimited servers</span><b class="rarity-common">yes</b></li>
            <li><span>Human support</span><b class="rarity-common">yes</b></li>
          </ul>
          <p class="muted" style="margin:14px 0 0;font-size:14.5px">Downloads unlock after payment confirmation.</p>
        </div>
      </aside>
    </div>

    ${s.related.length ? `
    <section class="section" style="padding-bottom:0">
      <div class="section-head"><h2 style="margin:0">More ${esc(s.category)} plugins</h2></div>
      <div class="grid cards">${s.related.map(scriptCard).join('')}</div>
    </section>` : ''}`;

  /* buy area reflects ownership, cart state and locks */
  function renderBuy() {
    const el = document.getElementById('buyArea');
    if (s.locked_for_you) {
      el.innerHTML = `<div class="notice err">Access is restricted. Contact support privately.</div>`;
      return;
    }
    if (s.owned) {
      el.innerHTML = `<a class="btn emerald block" href="/account.html#library">Open in your library</a>`;
      return;
    }
    if(s.pending_ref) {
      el.innerHTML=`<a class="btn gold block" href="${BF.orderUrl(s.pending_ref)}">Resume payment</a>
        <p class="muted">Review the items and saved price before paying.</p>`;
      return;
    }
    if(!s.price_now) {
      el.innerHTML='<p class="notice">This plugin is available by account grant. Contact support for access.</p>';
      return;
    }
    if (s.in_cart) {
      el.innerHTML = `<a class="btn gold block" href="/cart.html">Go to cart</a>
        <p class="center muted" style="margin:10px 0 0;font-size:14.5px">Already in your cart.</p>`;
      return;
    }
    el.innerHTML = `<button class="btn emerald block lg" id="addBtn">Add to cart</button>`;
    document.getElementById('addBtn').onclick = async (e) => {
      const r = await addToCart(s.slug, e.currentTarget);
      if (r) { s.in_cart = true; renderBuy(); }
    };
  }
  renderBuy();
  wireCards();

  const wr = document.getElementById('writeReview');
  if (wr) {
    wr.onclick = () => {
      const m = BF.modal(`
        <h3>Review ${esc(s.title)}</h3>
        <div class="field"><span class="label">Rating</span>
          <select id="rv"><option value="5">5 - excellent</option><option value="4">4 - good</option>
          <option value="3">3 - fine</option><option value="2">2 - disappointing</option><option value="1">1 - bad</option></select></div>
        <div class="field"><span class="label">Your review</span>
          <textarea id="rb" placeholder="What worked, what did not, would you buy it again?"></textarea></div>
        <div class="row" style="justify-content:flex-end"><button class="btn ghost sm" data-close>Cancel</button>
          <button class="btn emerald sm" id="rs">Post review</button></div>`);
      m.el.querySelector('#rs').onclick = async () => {
        try {
          await api(`/api/plugins/${encodeURIComponent(s.slug)}/reviews`, {
            method: 'POST',
            body: { rating: Number(m.el.querySelector('#rv').value), body: m.el.querySelector('#rb').value },
          });
          m.close();
          toast('Thanks - your review is live.');
          setTimeout(() => location.reload(), 800);
        } catch (err) { toast(err.message, 'err'); }
      };
    };
  }
});
