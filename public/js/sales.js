document.addEventListener('bf:ready', async () => {
  const { api, esc, money, scriptCard, wireCards } = BF;
  const list = document.getElementById('list');

  function countdownText(iso) {
    if (!iso) return 'No end date set';
    const end = new Date(String(iso).replace(' ', 'T') + 'Z').getTime();
    let s = Math.floor((end - Date.now()) / 1000);
    if (s <= 0) return 'Ending now';
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60);
    return d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`;
  }

  async function load() {
    try {
      const { scripts, saved_total } = await api('/api/sales');
      document.getElementById('saleSummary').innerHTML = scripts.length
        ? `<span class="pill red">${scripts.length} script${scripts.length === 1 ? '' : 's'} discounted</span>
           <span class="pill gold">Save up to ${money(Math.max(...scripts.map((s) => s.price_cents - s.price_now)))}</span>
           <span class="rating-line">${money(saved_total)} off across the whole sale</span>`
        : '<span class="pill grey">No active sales</span>';

      if (!scripts.length) {
        list.innerHTML = `<div class="panel empty" style="grid-column:1/-1">
          <span class="slot"><img src="/assets/tex/bedrock.svg" alt=""></span>
          <h3>Nothing is on sale at the moment</h3>
          <p>When an admin discounts a script it shows up here automatically.</p>
          <a class="btn emerald" href="/scripts.html" style="margin-top:12px">Browse the full shop</a></div>`;
        return;
      }

      list.innerHTML = scripts.map(scriptCard).join('');
      list.querySelectorAll('.card-body').forEach((body, i) => {
        const el = document.createElement('div');
        el.className = 'countdown';
        el.style.marginTop = '10px';
        // an open-ended sale is not urgent - only a real deadline gets the red treatment
        if (!scripts[i].sale_ends) el.style.color = 'var(--ink-faint)';
        el.textContent = countdownText(scripts[i].sale_ends);
        body.appendChild(el);
      });
      wireCards();
    } catch (e) {
      list.innerHTML = `<div class="notice err" style="grid-column:1/-1">${esc(e.message)}</div>`;
    }
  }

  load();
  /* the sale window is authoritative on the server; re-check while the page is open */
  setInterval(load, 60000);
});
