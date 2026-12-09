document.addEventListener('bf:ready', async () => {
  const { api, esc, tex, avatar, timeAgo, toast, State } = BF;
  const params = new URLSearchParams(location.search);
  const state = { channel: params.get('channel') || '', tag: (params.get('tag') || '').replace(/^#/, ''), q: '' };
  const feed = document.getElementById('feed');

  /* turn #hashtags into clickable filters, everything else escaped */
  function linkify(text) {
    return esc(text).replace(/#([a-z0-9_]{2,24})/gi,
      (_, t) => `<span class="hash" data-tag="${esc(t.toLowerCase())}">#${esc(t)}</span>`);
  }

  function syncUrl() {
    const u = new URLSearchParams();
    if (state.channel) u.set('channel', state.channel);
    if (state.tag) u.set('tag', state.tag);
    history.replaceState(null, '', u.toString() ? '?' + u : location.pathname);
  }

  /* ---------------- composer ---------------- */
  function renderComposer() {
    const c = document.getElementById('composer');
    if (!State.user) {
      c.innerHTML = `<div class="panel" style="margin-bottom:16px">
        <div class="row">
          <span class="slot sm"><img src="/assets/tex/emerald.svg" alt=""></span>
          <span class="grow">Sign in to post, reply and like.</span>
          <a class="btn emerald sm" href="/account.html?next=%2Fcommunity.html">Sign in</a>
        </div></div>`;
      return;
    }
    c.innerHTML = `<div class="panel" style="margin-bottom:16px">
      <div class="row" style="align-items:flex-start;gap:12px">
        ${avatar(State.user.skin)}
        <div class="grow">
          <textarea id="pb" style="min-height:84px" placeholder="Share a build, ask for help, drop a #tag..."></textarea>
          <div class="spread" style="margin-top:10px">
            <select id="pc" style="width:auto;min-width:170px"></select>
            <div class="row tight">
              <span class="muted" id="cnt" style="font-size:14px">0 / 1200</span>
              <button class="btn emerald sm" id="post">Post</button>
            </div>
          </div>
        </div>
      </div></div>`;
    const sel = document.getElementById('pc');
    sel.innerHTML = CHANNELS.map((ch) => `<option value="${esc(ch.id)}" ${ch.id === (state.channel || 'general') ? 'selected' : ''}>#${esc(ch.label)}</option>`).join('');
    const ta = document.getElementById('pb');
    ta.oninput = () => { document.getElementById('cnt').textContent = `${ta.value.length} / 1200`; };
    document.getElementById('post').onclick = async (e) => {
      const body = ta.value.trim();
      if (!body) return toast('Write something first.', 'err');
      e.currentTarget.disabled = true;
      try {
        await api('/api/community/posts', { method: 'POST', body: { body, channel: sel.value } });
        ta.value = '';
        document.getElementById('cnt').textContent = '0 / 1200';
        toast('Posted.');
        loadFeed(); loadTags();
      } catch (err) { toast(err.message, 'err'); }
      e.currentTarget.disabled = false;
    };
  }

  /* ---------------- channels ---------------- */
  let CHANNELS = [];
  async function loadChannels() {
    const { channels } = await api('/api/community/channels');
    CHANNELS = channels;
    document.getElementById('channels').innerHTML = [
      `<button class="chan ${!state.channel ? 'active' : ''}" data-ch="">
         <img src="${tex('grass_top')}" alt=""><span>all posts</span></button>`,
      ...channels.map((c) => `
        <button class="chan ${state.channel === c.id ? 'active' : ''}" data-ch="${esc(c.id)}" title="${esc(c.blurb)}">
          <img src="${tex(c.icon)}" alt=""><span>#${esc(c.label)}</span><span class="n">${c.count}</span></button>`),
    ].join('');
    document.querySelectorAll('[data-ch]').forEach((b) => {
      b.onclick = () => { state.channel = b.dataset.ch; state.tag = ''; syncUrl(); loadChannels(); renderComposer(); loadFeed(); };
    });
  }

  async function loadTags() {
    try {
      const { tags } = await api('/api/community/tags');
      document.getElementById('tags').innerHTML = tags.length
        ? tags.map((t) => `<button class="tag ${state.tag === t.tag ? 'active' : ''}" data-tag="${esc(t.tag)}">#${esc(t.tag)} ${t.n}</button>`).join('')
        : '<p class="muted" style="margin:0;font-size:14.5px">No tags yet.</p>';
    } catch {}
  }

  async function loadMembers() {
    try {
      const { members } = await api('/api/community/members');
      document.getElementById('members').innerHTML = members.slice(0, 14).map((m) => `
        <div class="row tight" style="margin-bottom:9px">
          ${avatar(m.skin, 'sm')}
          <span class="grow" style="font-size:14.5px;min-width:0">${esc(m.username)}</span>
          ${m.role === 'admin' ? '<span class="pill red">STAFF</span>' : `<span class="muted" style="font-size:14px">${m.posts}</span>`}
        </div>`).join('');
    } catch {}
  }

  /* ---------------- feed ---------------- */
  function postHtml(p) {
    return `
      <article class="chat-line" data-post="${p.id}">
        ${avatar(p.author.skin)}
        <div class="chat-body">
          <div class="chat-meta">
            <span class="chat-name ${p.author.role === 'admin' ? 'admin' : ''}">${esc(p.author.username)}</span>
            ${p.author.role === 'admin' ? '<span class="pill red">STAFF</span>' : ''}
            ${p.pinned ? '<span class="pill gold">PINNED</span>' : ''}
            <span class="tag plain">#${esc(p.channel)}</span>
            <span class="chat-time">${esc(timeAgo(p.created_at))}</span>
          </div>
          <div class="chat-text">${linkify(p.body)}</div>
          <div class="chat-actions">
            <button data-like="${p.id}" class="${p.liked ? 'liked' : ''}">&#9829; ${p.likes}</button>
            <button data-open="${p.id}">&#9998; ${p.comment_count} ${p.comment_count === 1 ? 'reply' : 'replies'}</button>
            ${p.mine ? `<button data-del="${p.id}">delete</button>` : ''}
          </div>
          <div class="comments hidden" data-comments="${p.id}"></div>
        </div>
      </article>`;
  }

  async function loadFeed() {
    feed.innerHTML = '<div class="loader">Loading</div>';
    const u = new URLSearchParams();
    if (state.channel) u.set('channel', state.channel);
    if (state.tag) u.set('tag', state.tag);
    if (state.q) u.set('q', state.q);

    const chip = document.getElementById('activeFilter');
    chip.innerHTML = [
      state.channel ? `<span class="tag active">#${esc(state.channel)}</span>` : '',
      state.tag ? `<span class="tag active">#${esc(state.tag)}</span>` : '',
      state.q ? `<span class="tag active">"${esc(state.q)}"</span>` : '',
    ].join('');

    try {
      const { posts } = await api('/api/community/posts?' + u.toString());
      feed.innerHTML = posts.length
        ? posts.map(postHtml).join('')
        : `<div class="panel empty"><span class="slot"><img src="/assets/tex/bedrock.svg" alt=""></span>
           <h3>Nothing here yet</h3><p>Be the first to post in this channel.</p></div>`;
      wireFeed();
    } catch (e) {
      feed.innerHTML = `<div class="notice err">${esc(e.message)}</div>`;
    }
  }

  function wireFeed() {
    feed.querySelectorAll('[data-tag]').forEach((el) => {
      el.onclick = () => { state.tag = el.dataset.tag; state.channel = ''; syncUrl(); loadChannels(); loadTags(); loadFeed(); };
    });

    feed.querySelectorAll('[data-like]').forEach((b) => {
      b.onclick = async () => {
        if (!State.user) return BF.requireLogin('Sign in to like posts.');
        try {
          const r = await api(`/api/community/posts/${b.dataset.like}/like`, { method: 'POST' });
          b.classList.toggle('liked', r.liked);
          b.innerHTML = '&#9829; ' + r.likes;
        } catch (e) { toast(e.message, 'err'); }
      };
    });

    feed.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        if (!(await BF.confirmBox('Delete this post?', 'It disappears for everyone.', 'Delete'))) return;
        try { await api('/api/community/posts/' + b.dataset.del, { method: 'DELETE' }); loadFeed(); loadTags(); }
        catch (e) { toast(e.message, 'err'); }
      };
    });

    feed.querySelectorAll('[data-open]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.open;
        const box = feed.querySelector(`[data-comments="${id}"]`);
        if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
        box.classList.remove('hidden');
        box.innerHTML = '<div class="loader" style="padding:14px">Loading</div>';
        try {
          const { post } = await api('/api/community/posts/' + id);
          box.innerHTML = `
            ${post.comments.map((c) => `
              <div class="chat-line" style="background:rgba(0,0,0,.24);margin-bottom:8px">
                ${avatar(c.author.skin, 'sm')}
                <div class="chat-body">
                  <div class="chat-meta">
                    <span class="chat-name ${c.author.role === 'admin' ? 'admin' : ''}" style="font-size:13px">${esc(c.author.username)}</span>
                    <span class="chat-time">${esc(timeAgo(c.created_at))}</span>
                  </div>
                  <div class="chat-text" style="font-size:15.5px">${linkify(c.body)}</div>
                </div>
              </div>`).join('') || '<p class="muted" style="font-size:14.5px">No replies yet.</p>'}
            ${State.user ? `
              <div class="row" style="margin-top:10px">
                <input type="text" class="grow" placeholder="Write a reply" data-cin="${id}">
                <button class="btn sm emerald" data-csend="${id}">Reply</button>
              </div>` : '<p class="muted" style="font-size:14.5px"><a href="/account.html">Sign in</a> to reply.</p>'}`;

          const send = box.querySelector(`[data-csend="${id}"]`);
          if (send) {
            const input = box.querySelector(`[data-cin="${id}"]`);
            const go = async () => {
              if (!input.value.trim()) return;
              try {
                await api(`/api/community/posts/${id}/comments`, { method: 'POST', body: { body: input.value } });
                input.value = '';
                send.click();
              } catch (e) { toast(e.message, 'err'); }
            };
            send.onclick = async () => {
              if (input.value.trim()) return go();
              box.classList.add('hidden');
              b.click();
            };
            input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
          }
        } catch (e) { box.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; }
      };
    });
  }

  document.getElementById('tags').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tag]');
    if (!b) return;
    state.tag = state.tag === b.dataset.tag ? '' : b.dataset.tag;
    state.channel = '';
    syncUrl(); loadChannels(); loadTags(); loadFeed();
  });

  let t;
  document.getElementById('q').oninput = (e) => {
    clearTimeout(t);
    t = setTimeout(() => { state.q = e.target.value.trim(); loadFeed(); }, 260);
  };
  document.getElementById('clearFilters').onclick = () => {
    state.channel = ''; state.tag = ''; state.q = '';
    document.getElementById('q').value = '';
    syncUrl(); loadChannels(); loadTags(); loadFeed();
  };

  await loadChannels();
  renderComposer();
  loadTags();
  loadMembers();
  loadFeed();
});
