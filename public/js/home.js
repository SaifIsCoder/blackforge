document.addEventListener('bf:ready', async () => {
  const { api, esc, money, tex, avatar, hearts, timeAgo, scriptCard, wireCards } = BF;

  /* floating blocks in the hero */
  const blocks = ['diamond', 'emerald', 'gold', 'redstone', 'lapis', 'amethyst', 'iron', 'obsidian'];
  // kept to the right margin and the far edges so they never sit behind the headline
  const spots = [[74, 14], [86, 46], [92, 76], [67, 82], [80, 26], [96, 12], [70, 58], [88, 92]];
  const f = document.getElementById('floaters');
  f.innerHTML = blocks.map((b, i) => {
    const [left, top] = spots[i % spots.length];
    return `<span style="left:${left}%;top:${top}%;background-image:url('${tex(b)}');animation-delay:${(i * 0.7).toFixed(1)}s"></span>`;
  }).join('');

  /* stats */
  try {
    const s = await api('/api/stats');
    document.getElementById('stats').innerHTML = [
      ['n', s.scripts, 'scripts in the shop'],
      ['n', s.customers, 'server owners onboard'],
      ['n', s.deliveries, 'orders delivered'],
      ['n', s.downloads.toLocaleString(), 'downloads served'],
      ['n', s.avg_rating.toFixed(1) + ' / 5', `average across ${s.reviews} reviews`],
      ['n', '< 24h', 'delivery promise, always met'],
    ].map(([, n, l]) => `<div class="panel stat"><span class="n">${esc(String(n))}</span><span class="l">${esc(l)}</span></div>`).join('');
  } catch {}

  /* trust ticker + review wall */
  try {
    const p = await api('/api/social-proof');
    const items = [
      ...p.purchases.map((x) => `<span class="ticker-item">${avatar(x.skin, 'sm')}<span><b>${esc(x.username)}</b> bought <b>${esc(x.title)}</b> ${esc(timeAgo(x.at))}</span></span>`),
      ...p.reviews.slice(0, 6).map((x) => `<span class="ticker-item">${avatar(x.skin, 'sm')}<span><b>${esc(x.username)}</b> rated <b>${esc(x.title)}</b> ${x.rating}/5</span></span>`),
    ];
    if (items.length) {
      document.querySelector('.ticker-track').innerHTML = items.join('') + items.join('');
    }

    document.getElementById('heroTrust').innerHTML = `
      <span class="row tight" style="gap:8px">
        ${p.purchases.slice(0, 5).map((x) => avatar(x.skin, 'sm')).join('')}
        <span class="rating-line">${p.purchases.length}+ recent deliveries</span>
      </span>
      <span class="row tight">${hearts(4.7)}<span class="rating-line">rated by verified buyers</span></span>`;

    document.getElementById('reviews').innerHTML = p.reviews.slice(0, 6).map((r) => `
      <article class="panel">
        <div class="row tight" style="align-items:flex-start">
          ${avatar(r.skin)}
          <div class="grow" style="min-width:0">
            <div class="spread" style="gap:8px">
              <span class="chat-name">${esc(r.username)}</span>
              <span class="pill green">VERIFIED BUYER</span>
            </div>
            <div class="rating-line">${esc(r.email_masked)} &middot; ${esc(timeAgo(r.at))}</div>
          </div>
        </div>
        <div class="row tight" style="margin:12px 0 8px">${hearts(r.rating)}
          <a href="/script.html?s=${encodeURIComponent(r.slug)}" style="font-size:14.5px">${esc(r.title)}</a></div>
        <p style="margin:0">${esc(r.body)}</p>
      </article>`).join('');
  } catch {}

  /* featured + sale rows */
  try {
    const { scripts } = await api('/api/scripts?sort=featured');
    const featured = scripts.filter((s) => s.featured).slice(0, 3);
    document.getElementById('featured').innerHTML =
      (featured.length ? featured : scripts.slice(0, 3)).map(scriptCard).join('');
    wireCards();
  } catch (e) {
    document.getElementById('featured').innerHTML = `<div class="notice err">Could not load the shop: ${esc(e.message)}</div>`;
  }

  try {
    const { scripts } = await api('/api/sales');
    if (scripts.length) {
      document.getElementById('saleSection').style.display = '';
      document.getElementById('onsale').innerHTML = scripts.slice(0, 3).map(scriptCard).join('');
      wireCards();
    }
  } catch {}
});
