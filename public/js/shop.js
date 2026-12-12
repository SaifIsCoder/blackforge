document.addEventListener('bf:ready', async () => {
  const { api, esc, scriptCard, wireCards } = BF;
  const params = new URLSearchParams(location.search);
  const state = {
    q: params.get('q') || '',
    category: params.get('category') || 'all',
    sort: params.get('sort') || 'featured',
    sale: params.get('sale') === '1',
  };

  const $q = document.getElementById('q');
  const $sort = document.getElementById('sort');
  const $sale = document.getElementById('saleOnly');
  $q.value = state.q;
  $sort.value = state.sort;
  $sale.checked = state.sale;

  let generation=0;
  load();
  try {
    const { categories } = await api('/api/categories');
    const total = categories.reduce((a, c) => a + c.n, 0);
    document.getElementById('cats').innerHTML =
      [`<button class="tag ${state.category === 'all' ? 'active' : ''}" data-cat="all">ALL (${total})</button>`]
        .concat(categories.map((c) =>
          `<button class="tag ${state.category === c.category ? 'active' : ''}" data-cat="${esc(c.category)}">${esc(c.category.toUpperCase())} (${c.n})</button>`))
        .join('');
    document.querySelectorAll('[data-cat]').forEach((b) => {
      b.onclick = () => {
        state.category = b.dataset.cat;
        document.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('active', x === b));
        load();
      };
    });
  } catch {}

  async function load() {
    const request=++generation;
    const url = new URLSearchParams();
    if (state.q) url.set('q', state.q);
    if (state.category !== 'all') url.set('category', state.category);
    if (state.sort) url.set('sort', state.sort);
    if (state.sale) url.set('sale', '1');
    history.replaceState(null, '', url.toString() ? '?' + url : location.pathname);

    const list = document.getElementById('list');
    list.innerHTML = '<div class="loader">Loading</div>';
    try {
      const { scripts } = await api('/api/plugins?' + url.toString());
      if(request!==generation)return;
      document.getElementById('count').textContent =
        scripts.length ? `${scripts.length} plugin${scripts.length === 1 ? '' : 's'}` : '';
      list.innerHTML = scripts.length
        ? scripts.map(scriptCard).join('')
        : `<div class="panel empty" style="grid-column:1/-1">
             <span class="slot"><img src="/assets/tex/bedrock.svg" alt=""></span>
             <h3>Nothing matched</h3>
             <p>Try a different search, or clear the filters.</p>
           </div>`;
      wireCards();
    } catch (e) {
      if(request!==generation)return;
      list.innerHTML = `<div class="notice err" style="grid-column:1/-1">${esc(e.message)}</div>`;
    }
  }

  let t;
  $q.oninput = () => { clearTimeout(t); t = setTimeout(() => { state.q = $q.value.trim(); load(); }, 260); };
  $sort.onchange = () => { state.sort = $sort.value; load(); };
  $sale.onchange = () => { state.sale = $sale.checked; load(); };

  const cfg = BF.State.config || {};
  document.getElementById('curr').textContent = cfg.currency_symbol === '$' ? 'USD' : cfg.currency_symbol;
});
