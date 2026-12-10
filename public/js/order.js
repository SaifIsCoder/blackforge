document.addEventListener('bf:ready', async () => {
  const { api, esc, money, tex, timeAgo, toast, State } = BF;
  const params = new URLSearchParams(location.search);
  const ref = params.get('ref');
  const returnedFromCheckout = params.get('payment') === 'returned';
  const root = document.getElementById('root');

  if (!State.user) { BF.requireLogin('Sign in to view this order.'); return; }
  if (!ref) { root.innerHTML = '<div class="notice err">No order reference given.</div>'; return; }

  const copyBtn = (val) => `<button class="copy" data-copy="${esc(val)}" title="Copy">copy</button>`;

  const STATUS = {
    awaiting_payment: { pill: 'gold', label: 'AWAITING YOUR PAYMENT' },
    awaiting_verification: { pill: 'blue', label: 'CHECKING YOUR PAYMENT' },
    paid: { pill: 'green', label: 'UNLOCKED' },
    rejected: { pill: 'red', label: 'NEEDS ATTENTION' },
    cancelled: { pill: 'grey', label: 'CANCELLED' },
  };

  async function load() {
    let data;
    try { data = await api('/api/orders/' + encodeURIComponent(ref)); }
    catch (e) {
      root.innerHTML = `<div class="panel empty"><span class="slot"><img src="/assets/tex/bedrock.svg" alt=""></span>
        <h2>${esc(e.message)}</h2><a class="btn emerald" href="/account.html#orders">Your orders</a></div>`;
      return;
    }

    let o = data.order;
    const method = data.method;
    const providerId = o.hosted_provider;
    const provider = { stripe: 'Stripe', safepay: 'Safepay' }[providerId];
    let returnedPaymentPending = returnedFromCheckout;
    if (providerId === 'stripe' && returnedFromCheckout && o.status === 'awaiting_payment') {
      try {
        const result = await api(`/api/orders/${encodeURIComponent(ref)}/stripe-checkout`, {
          method: 'POST', body: { confirmOnly: true },
        });
        if (result.order) o = result.order;
        else if (!result.pending) {
          returnedPaymentPending = false;
          o = (await api('/api/orders/' + encodeURIComponent(ref))).order;
        }
      } catch {
        // Keep polling the saved order if Stripe is temporarily unavailable.
      }
    }
    const retryPayment = ['expired', 'failed'].includes(o.payment_attempt);
    const waitingForPayment = !retryPayment && (returnedPaymentPending || o.payment_attempt === 'pending');
    const st = STATUS[o.status] || STATUS.awaiting_payment;
    const hours = o.window_hours || 24;
    const proofLimit = State.config?.proof_limit_mb || 4;

    const stepIndex = { awaiting_payment: 0, awaiting_verification: 1, paid: 2, rejected: 1, cancelled: 0 }[o.status];

    root.innerHTML = `
      <div class="spread" style="margin-bottom:18px">
        <div>
          <span class="kicker">Order ${esc(o.ref)}</span>
          <h1 style="margin:0">${o.status === 'paid' ? 'Paid and unlocked' : 'Complete your payment'}</h1>
        </div>
        <span class="pill ${st.pill}">${st.label}</span>
      </div>

      ${o.status === 'awaiting_verification' ? `
        <div class="notice info" style="margin-bottom:20px">
          <b>Payment received.</b> Your scripts will be available within <b>${hours} hours</b> &mdash; usually far sooner.
          Every admin has been alerted by email and WhatsApp. If it takes longer than ${hours} hours,
          post in <a href="/community.html?channel=script-help">#script-help</a> with reference <b>${esc(o.ref)}</b> and we will chase it.
        </div>` : ''}

      ${o.status === 'paid' ? `
        <div class="notice" style="margin-bottom:20px">
          <b>${provider ? 'Your downloads are ready.' : 'All done.'}</b>
          ${o.items.length} file${o.items.length === 1 ? '' : 's'} unlocked.
          <a href="/account.html#library">Open your library</a>.
        </div>` : ''}

      ${o.status === 'rejected' ? `
        <div class="notice err" style="margin-bottom:20px">
          <b>We could not match this payment.</b> ${esc(o.admin_note || '')}
          Reply in <a href="/community.html?channel=script-help">#script-help</a> with reference ${esc(o.ref)}.
        </div>` : ''}

      <div class="order-grid">
        <div class="stack">
          ${provider && o.status === 'awaiting_payment' ? `
          <section class="panel">
            <h2 class="panel-title">${esc(o.method)}</h2>
            ${waitingForPayment
              ? `<p class="muted" role="status">Waiting for ${provider} to confirm payment.</p><button class="btn" id="refresh-payment">Check payment status</button>`
              : `<p class="muted">${retryPayment ? 'The previous payment did not complete. You can try again.'
                : `Pay on ${provider}’s hosted test checkout to unlock your downloads.`}</p>
                <button class="btn emerald" id="hosted-checkout">${retryPayment ? 'Try again with' : 'Pay with'} ${provider}</button>`}
          </section>` : ''}

          ${!provider && o.status === 'awaiting_payment' ? `
          <section class="panel">
            <h2 class="panel-title">1. Send exactly this amount</h2>
            <div class="row" style="gap:20px;align-items:center;margin-bottom:16px">
              <div class="grow">
                <span class="label" style="display:block;font-family:var(--font-pixel);font-size:13px;color:var(--ink-dim);margin-bottom:8px">AMOUNT</span>
                <span class="price" style="font-size:30px">${money(o.total_cents)}</span>
              </div>
              <div class="grow">
                <span class="label" style="display:block;font-family:var(--font-pixel);font-size:13px;color:var(--ink-dim);margin-bottom:8px">REFERENCE &mdash; PUT THIS IN THE TRANSFER NOTE</span>
                <div class="ref-box">${esc(o.ref)} ${copyBtn(o.ref)}</div>
              </div>
            </div>
            <p class="muted" style="margin:0;font-size:14.5px">Payments without the reference take longer to match. It is the fastest thing you can do to help us.</p>
          </section>

          <section class="panel">
            <div class="spread" style="margin-bottom:14px">
              <h2 class="panel-title" style="margin:0">2. Pay into one of these</h2>
              <select id="methodPick" style="width:auto;min-width:180px">
                ${(data.methods || []).map((m) => `<option value="${esc(m.id)}" ${method && m.id === method.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
              </select>
            </div>
            <div id="methodBox"></div>
          </section>

          <section class="panel">
            <h2 class="panel-title">3. Tell us it is done</h2>
            <div class="field">
              <span class="label">Transaction ID / TID (optional but speeds things up)</span>
              <input type="text" id="txn" placeholder="e.g. TXN884120">
            </div>
            <div class="field">
              <span class="label">Anything we should know? (optional)</span>
              <textarea id="note" style="min-height:80px" placeholder="e.g. paid from a family member's account"></textarea>
            </div>
            <div class="field">
              <span class="label">Screenshot or receipt (optional, max ${proofLimit} MB)</span>
              <input type="file" id="proof" accept="image/*,application/pdf">
            </div>
            <button class="btn emerald block lg" id="claim">I have paid ${money(o.total_cents)}</button>
            <p class="muted center" style="margin:12px 0 0;font-size:14.5px">This alerts every admin instantly. Please only press it once you have actually sent the money.</p>
          </section>` : ''}

          ${o.status !== 'awaiting_payment' ? `
          <section class="panel">
            <h2 class="panel-title">${provider ? 'Payment details' : 'Payment details you sent'}</h2>
            <div class="kv"><span class="muted">Method</span><b>${esc(o.method)}</b></div>
            <div class="kv"><span class="muted">Amount</span><b>${money(o.total_cents)}</b></div>
            <div class="kv"><span class="muted">Reference</span><b>${esc(o.ref)}</b></div>
            ${o.txn_ref ? `<div class="kv"><span class="muted">Transaction ID</span><b>${esc(o.txn_ref)}</b></div>` : ''}
            ${o.note ? `<div class="kv"><span class="muted">Your note</span><b>${esc(o.note)}</b></div>` : ''}
            ${provider ? '' : `<div class="kv"><span class="muted">Receipt attached</span><b>${o.has_proof ? 'yes' : 'no'}</b></div>`}
          </section>` : ''}
        </div>

        <aside class="stack">
          <div class="panel">
            <h3 class="panel-title">In this order</h3>
            ${o.items.map((i) => `
              <div class="row tight" style="margin-bottom:10px">
                <span class="slot sm"><img src="${tex(i.icon)}" alt=""></span>
                <a class="grow" href="/script.html?s=${encodeURIComponent(i.slug)}" style="font-size:15.5px">${esc(i.title)}</a>
                <span class="price" style="font-size:18px">${money(i.price_cents)}</span>
                ${provider && o.status === 'paid' ? `<a class="btn emerald sm" href="/api/download/${encodeURIComponent(i.slug)}"
                  aria-label="Download ${esc(i.title)}">Download</a>` : ''}
              </div>`).join('')}
            <hr class="mc">
            <div class="spread"><b class="pixel" style="font-size:18px">TOTAL</b><span class="price">${money(o.total_cents)}</span></div>
          </div>

          <div class="panel">
            <h3 class="panel-title">Progress</h3>
            <ul class="steps">
              <li class="${stepIndex > 0 ? 'done' : 'now'}"><span class="dot"></span><span><b>Order created</b><br><span class="muted" style="font-size:14.5px">${esc(timeAgo(o.created_at))}</span></span></li>
              ${provider ? `
              <li class="${o.status === 'paid' ? 'done' : ''}"><span class="dot"></span><span><b>${provider} confirms and unlocks</b><br><span class="muted" style="font-size:14.5px">${o.verified_at ? esc(timeAgo(o.verified_at)) : 'waiting for payment'}</span></span></li>` : `
              <li class="${stepIndex > 1 ? 'done' : stepIndex === 1 ? 'now' : ''}"><span class="dot"></span><span><b>You report the payment</b><br><span class="muted" style="font-size:14.5px">${o.claimed_at ? esc(timeAgo(o.claimed_at)) : 'waiting for you'}</span></span></li>
              <li class="${stepIndex > 1 ? 'done' : ''}"><span class="dot"></span><span><b>Admin verifies and unlocks</b><br><span class="muted" style="font-size:14.5px">${o.verified_at ? esc(timeAgo(o.verified_at)) : 'within ' + hours + ' hours'}</span></span></li>`}
            </ul>
            ${!provider && o.status === 'awaiting_payment' ? `<button class="btn sm block" id="cancel" style="margin-top:14px">Cancel this order</button>` : ''}
          </div>

          <div class="panel">
            <h3 class="panel-title">Need a hand?</h3>
            <p class="muted" style="margin:0 0 12px;font-size:15.5px">Post your order reference in #script-help and an admin will pick it up.</p>
            <a class="btn sm block" href="/community.html?channel=script-help">Open #script-help</a>
          </div>
        </aside>
      </div>`;

    const checkoutButton = document.getElementById('hosted-checkout');
    if (checkoutButton) {
      checkoutButton.onclick = async () => {
        checkoutButton.disabled = true;
        try {
          const result = await api(`/api/orders/${encodeURIComponent(o.ref)}/${providerId}-checkout`, { method: 'POST' });
          if (result.url) location.assign(result.url);
          else if (result.pending) location.assign(`/order.html?ref=${encodeURIComponent(ref)}&payment=returned`);
          else await load();
        } catch (e) {
          toast(e.message, 'err');
          checkoutButton.disabled = false;
        }
      };
    }

    const refreshPayment = document.getElementById('refresh-payment');
    if (refreshPayment) {
      refreshPayment.onclick = () => location.reload();
      let checksLeft = 15;
      const checkPayment = async () => {
        try {
          const result = await api('/api/orders/' + encodeURIComponent(ref));
          if (result.order.status !== 'awaiting_payment' || ['expired', 'failed'].includes(result.order.payment_attempt)) {
            await load();
            return;
          }
        } catch {
          // The buyer can also refresh the status manually.
        }
        if (--checksLeft > 0) setTimeout(checkPayment, 2000);
      };
      setTimeout(checkPayment, 2000);
    }

    /* copy buttons */
    root.querySelectorAll('[data-copy]').forEach((b) => {
      b.onclick = async () => {
        try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied.'); }
        catch { toast('Copy failed - select it manually.', 'err'); }
      };
    });

    /* payment method details */
    const box = document.getElementById('methodBox');
    const pick = document.getElementById('methodPick');
    function showMethod(id) {
      const m = (data.methods || []).find((x) => x.id === id) || method;
      if (!m || !box) return;
      box.innerHTML = `
        <div class="row tight" style="margin-bottom:12px">
          <span class="slot sm"><img src="${tex(m.icon)}" alt=""></span>
          <b class="pixel" style="font-size:18px">${esc(m.label)}</b>
        </div>
        ${(m.fields || []).map((f) => `<div class="kv"><span class="muted">${esc(f.k)}</span><b>${esc(f.v)} ${copyBtn(f.v)}</b></div>`).join('')}
        ${m.note ? `<p class="muted" style="margin:12px 0 0;font-size:14.5px">${esc(m.note)}</p>` : ''}`;
      box.querySelectorAll('[data-copy]').forEach((b) => {
        b.onclick = async () => {
          try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied.'); } catch {}
        };
      });
    }
    if (pick) { showMethod(pick.value); pick.onchange = () => showMethod(pick.value); }

    /* claim */
    const claim = document.getElementById('claim');
    if (claim) {
      claim.onclick = async () => {
        claim.disabled = true;
        claim.textContent = 'Notifying the team';
        const file = document.getElementById('proof').files[0];
        let proof = '';
        if (file) {
          if (file.size > proofLimit * 1024 * 1024) {
            toast(`That file is over ${proofLimit} MB.`, 'err');
            claim.disabled = false; claim.textContent = 'I have paid ' + money(o.total_cents);
            return;
          }
          proof = await new Promise((res, rej) => {
            const fr = new FileReader();
            fr.onload = () => res(fr.result);
            fr.onerror = rej;
            fr.readAsDataURL(file);
          });
        }
        try {
          const r = await api(`/api/orders/${encodeURIComponent(o.ref)}/claim`, {
            method: 'POST',
            body: { txn_ref: document.getElementById('txn').value, note: document.getElementById('note').value, proof },
          });
          toast(r.message);
          load();
        } catch (e) {
          toast(e.message, 'err');
          claim.disabled = false;
          claim.textContent = 'I have paid ' + money(o.total_cents);
        }
      };
    }

    const cancel = document.getElementById('cancel');
    if (cancel) {
      cancel.onclick = async () => {
        if (!(await BF.confirmBox('Cancel this order?', 'The items are not returned to your cart.', 'Cancel order'))) return;
        try { await api(`/api/orders/${encodeURIComponent(o.ref)}/cancel`, { method: 'POST' }); load(); }
        catch (e) { toast(e.message, 'err'); }
      };
    }
  }

  load();
});
