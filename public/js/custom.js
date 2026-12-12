document.addEventListener('bf:ready', async () => {
  const { api, esc, money, timeAgo, toast, State } = BF;
  const formArea = document.getElementById('formArea');
  const mine = document.getElementById('mine');

  let opts = { categories: ['plugin'], platforms: ['Paper / Spigot'] };
  try { opts = await api('/api/custom-requests/options'); } catch {}

  if (!State.user) {
    formArea.innerHTML = `
      <div class="panel empty">
        <span class="slot"><img src="/assets/tex/redstone.svg" alt=""></span>
        <h2>Sign in to send a brief</h2>
        <p class="muted">We tie every request to an account so you can track the quote and reply to it later.</p>
        <div class="row" style="justify-content:center;margin-top:16px">
          <a class="btn emerald" href="/account.html?next=%2Fcustom.html">Sign in / register</a>
        </div>
      </div>`;
    return;
  }

  formArea.innerHTML = `
    <form class="panel" id="reqForm">
      <h2 class="panel-title">Tell us what to build</h2>

      <div class="field">
        <span class="label">Title *</span>
        <input type="text" id="title" maxlength="120" required placeholder="e.g. Seasonal event framework with a live leaderboard">
      </div>

      <div class="row" style="gap:14px;align-items:flex-start">
        <div class="field grow" style="min-width:180px">
          <span class="label">Type</span>
          <select id="category">${opts.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
        </div>
        <div class="field grow" style="min-width:200px">
          <span class="label">Server software</span>
          <select id="platform">${opts.platforms.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select>
        </div>
        <div class="field" style="min-width:130px">
          <span class="label">MC version</span>
          <input type="text" id="mc_version" value="1.21" maxlength="20">
        </div>
      </div>

      <div class="row" style="gap:14px;align-items:flex-start">
        <div class="field grow" style="min-width:170px">
          <span class="label">Budget (${esc(opts.currency_symbol || '$')}, optional)</span>
          <input type="number" id="budget" min="0" step="1" placeholder="leave blank for open">
        </div>
        <div class="field grow" style="min-width:170px">
          <span class="label">Deadline (optional)</span>
          <input type="text" id="deadline" maxlength="40" placeholder="e.g. before the winter break">
        </div>
      </div>

      <div class="field">
        <span class="label">The brief * (30 characters minimum &mdash; more detail means a tighter quote)</span>
        <textarea id="description" style="min-height:190px" required
          placeholder="What should players see and do? What does staff configure? Peak player count? Anything it has to integrate with?"></textarea>
      </div>

      <div class="field">
        <span class="label">Best contact (defaults to your account email)</span>
        <input type="text" id="contact" maxlength="120" placeholder="${esc(State.user.email)}">
      </div>

      <div class="notice info" style="margin-bottom:16px">
        Track replies in your private request inbox.
      </div>

      <button class="btn emerald block lg" type="submit">Send the brief</button>
    </form>`;

  document.getElementById('reqForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Sending to the team';
    const body = {
      title: document.getElementById('title').value,
      category: document.getElementById('category').value,
      platform: document.getElementById('platform').value,
      mc_version: document.getElementById('mc_version').value,
      budget: document.getElementById('budget').value,
      deadline: document.getElementById('deadline').value,
      description: document.getElementById('description').value,
      contact: document.getElementById('contact').value,
    };
    try {
      const r = await api('/api/custom-requests', { method: 'POST', body });
      BF.modal(`
        <h3>Brief sent</h3>
        <p>Your reference is <b class="pixel" style="color:var(--gold-hi)">${esc(r.ref)}</b>.</p>
        <p class="muted">${esc(r.message)}</p>
        <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn emerald sm" data-close>Got it</button></div>`);
      e.target.reset();
      loadMine();
    } catch (err) { toast(err.message, 'err'); }
    btn.disabled = false;
    btn.textContent = 'Send the brief';
  };

  function loadMine(){ window.requestInbox(mine,api,esc,toast,false); }
  loadMine();
  if(location.hash==='#mine')mine.scrollIntoView();
});
