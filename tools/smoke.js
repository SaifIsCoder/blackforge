if(process.env.NODE_ENV!=='test'||!process.env.BASE?.startsWith('http://127.0.0.1:')||!require('node:path').basename(process.cwd()).startsWith('blockforge-test-')) throw new Error('Use npm test');
/* End-to-end smoke test against a running server. */
const BASE = process.env.BASE || 'http://localhost:3000';
const ADMIN = process.env.ADMIN_PANEL_PATH || '/vault-7f3a91';

let pass = 0, fail = 0;
const jars = {};
function jar(name) { return (jars[name] = jars[name] || {}); }

async function call(name, path, { method = 'GET', body, raw } = {}) {
  const cookies = Object.entries(jar(name)).map(([k, v]) => `${k}=${v}`).join('; ');
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookies ? { Cookie: cookies } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const setC = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of setC) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar(name)[pair.slice(0, i)] = pair.slice(i + 1);
  }
  if (raw) return { status: res.status, text: await res.text(), res };
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

function check(label, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + label); }
  else { fail++; console.log('  FAIL  ' + label + (extra ? '  -> ' + JSON.stringify(extra).slice(0, 300) : '')); }
}

(async () => {
  console.log('\nBlockForge end-to-end smoke test\n' + '-'.repeat(50));

  /* ---- public ---- */
  let r = await call('anon', '/api/scripts');
  check('catalogue loads', r.status === 200 && r.data.scripts.length > 0, r.data);
  const first = r.data.scripts.find((s) => !s.on_sale) || r.data.scripts[0];

  r = await call('anon', '/api/social-proof');
  check('social proof masks emails',
    r.status === 200 && r.data.purchases.length > 0 && /\*/.test(r.data.purchases[0].email_masked), r.data);

  r = await call('anon', '/api/sales');
  const salesBefore = r.data.scripts.length;
  check('sales endpoint responds', r.status === 200);

  /* ---- customer journey ---- */
  const uname = 'Tester' + Math.floor(Math.random() * 90000);
  const email = uname.toLowerCase() + '@example.com';
  r = await call('cust', '/api/auth/register', { method: 'POST', body: { username: uname, email, password: 'hunter22pass' } });
  check('register', r.status === 200 && r.data.user.role === 'customer', r.data);

  r = await call('cust', '/api/cart', { method: 'POST', body: { slug: first.slug } });
  check('add to cart', r.status === 200 && r.data.count === 1, r.data);

  const checkout={method:'POST',body:{method:'stripe',key:crypto.randomUUID(),total_cents:1}};
  r = await call('cust','/api/checkout',checkout);
  check('checkout creates order', r.status === 200 && /^BF-/.test(r.data.order.ref), r.data);
  const ref = r.data.order.ref;
  check('trusted totals',r.data.order.total_cents===first.price_now);
  check('checkout retry returns same order',(await call('cust','/api/checkout',checkout)).data.order.ref===ref);
  check('hosted only', r.data.order.payment_provider==='stripe');
  r = await call('cust', '/api/cart');
  check('cart emptied after checkout', r.data.count === 0, r.data);

  r = await call('cust', `/api/download/${first.slug}`);
  check('download blocked before payment', r.status === 403, r.data);

  r = await call('cust', `/api/orders/${ref}/claim`, { method: 'POST', body: { txn_ref: 'TXN-SMOKE-1', note: 'automated test' } });
  check('claims disabled',r.status===404);

  /* ---- admin is hidden ---- */
  r = await call('x', '/api/auth/login', { method: 'POST', body: { identifier: 'Notch_Admin', password: 'ForgeMaster#2024' } });
  check('admin cannot use the public login form', r.status === 401, r.data);

  r = await call('x', ADMIN + '/api/login', { method: 'POST', body: { identifier: uname, password: 'hunter22pass' } });
  check('customer cannot use the admin terminal', r.status === 401, r.data);

  r = await call('x', ADMIN + '/api/orders');
  check('admin API 404s without a session', r.status === 404, r.data);

  r = await call('anon', '/dashboard.html', { raw: true });
  check('dashboard is not served from the public root', r.status === 404);

  /* ---- admin session ---- */
  r = await call('adm', ADMIN + '/api/login', { method: 'POST', body: { identifier: 'Notch_Admin', password: 'ForgeMaster#2024' } });
  check('primary admin signs in', r.status === 200 && r.data.admin.is_primary === true, r.data);

  r = await call('adm', ADMIN + '/api/overview');
  check('reports grouped',Array.isArray(r.data.revenue));
  check('verification disabled',(await call('adm',ADMIN+'/api/orders/'+ref+'/verify',{method:'POST',body:{}})).status===404);
  const {db,get}=require('../src/db');
  const o=await get('SELECT * FROM orders WHERE ref=?',ref);
  const fixture=await require('./fixture')(BASE,o);
  check('Stripe callback',(await fixture.send())===204);
  await db.close();
  r = await call('cust', '/api/library');
  check('script lands in the library', r.status === 200 && r.data.items.some((i) => i.slug === first.slug), r.data);

  r = await call('cust', `/api/download/${first.slug}`, { raw: true });
  check('download works after verification', r.status === 200 && r.text.startsWith('PK'), { status: r.status });

  /* ---- per-user lock ---- */
  r = await call('adm', ADMIN + '/api/users?q=' + uname.toLowerCase());
  const target = r.data.users.find((u) => u.username === uname);
  check('admin can find the user', !!target, r.data);

  r = await call('adm', ADMIN + `/api/users/${target.id}/lock`, { method: 'POST', body: { script_id: first.id, locked: true } });
  check('admin locks one script for one user', r.status === 200 && r.data.locked === true, r.data);

  r = await call('cust', `/api/download/${first.slug}`);
  check('locked script cannot be downloaded', r.status === 403, r.data);

  r = await call('adm', ADMIN + `/api/users/${target.id}/lock`, { method: 'POST', body: { script_id: first.id, locked: false } });
  r = await call('cust', `/api/download/${first.slug}`, { raw: true });
  check('unlock restores the download', r.status === 200, { status: r.status });

  /* ---- sales are driven by the flag ---- */
  const sale = (Math.max(1, Math.round(first.price_cents * 0.5)) / 100).toFixed(2);
  r = await call('adm', ADMIN + `/api/scripts/${first.id}/sale`, { method: 'POST', body: { sale_price: sale } });
  check('admin puts a script on sale', r.status === 200 && r.data.script.on_sale === true, r.data);

  r = await call('anon', '/api/sales');
  check('sales page picks it up immediately', r.data.scripts.some((s) => s.id === first.id), r.data.scripts.map((s) => s.slug));

  r = await call('adm', ADMIN + `/api/scripts/${first.id}/sale`, { method: 'DELETE' });
  r = await call('anon', '/api/sales');
  check('ending the sale removes it immediately',
    !r.data.scripts.some((s) => s.id === first.id) && r.data.scripts.length === salesBefore, r.data.scripts.map((s) => s.slug));

  /* ---- only the primary admin appoints admins ---- */
  r = await call('adm2', ADMIN + '/api/login', { method: 'POST', body: { identifier: 'IronStaff', password: 'StaffKey#2024' } });
  check('staff admin signs in', r.status === 200 && r.data.admin.is_primary === false, r.data);

  r = await call('adm2', ADMIN + `/api/users/${target.id}/role`, { method: 'POST', body: { role: 'admin' } });
  check('staff admin cannot appoint admins', r.status === 403, r.data);

  r = await call('adm', ADMIN + `/api/users/${target.id}/role`, { method: 'POST', body: { role: 'admin' } });
  check('primary admin can appoint admins', r.status === 200 && r.data.role === 'admin', r.data);

  r = await call('adm', ADMIN + `/api/users/${target.id}/role`, { method: 'POST', body: { role: 'customer' } });
  check('primary admin can demote again', r.status === 200 && r.data.role === 'customer', r.data);

  /* ---- community ---- */
  r = await call('cust', '/api/auth/login', { method: 'POST', body: { identifier: uname, password: 'hunter22pass' } });
  check('customer can sign back in after a role round-trip', r.status === 200, r.data);

  r = await call('cust', '/api/community/posts', { method: 'POST', body: { body: 'Automated smoke post #testing #smoke', channel: 'general' } });
  check('community post with tags', r.status === 200 && r.data.post.tags.includes('testing'), r.data);
  const postId = r.data.post.id;

  r = await call('cust', `/api/community/posts/${postId}/like`, { method: 'POST' });
  check('like a post', r.status === 200 && r.data.liked === true, r.data);

  r = await call('anon', '/api/community/posts?tag=smoke');
  check('tag filter works', r.data.posts.some((p) => p.id === postId), r.data.posts.length);

  r = await call('cust', `/api/community/posts/${postId}`, { method: 'DELETE' });
  check('author can delete their post', r.status === 200, r.data);

  /* ---- custom request ---- */
  r = await call('cust', '/api/custom-requests', {
    method: 'POST',
    body: { title: 'Smoke test request', description: 'x'.repeat(60), category: 'plugin', budget: 100 },
  });
  check('custom request fans out to admins', r.status === 200 && /^REQ-/.test(r.data.ref) && r.data.notified.emails >= 1, r.data);

  r = await call('adm', ADMIN + '/api/requests');
  check('request reaches the dashboard', r.data.requests.some((x) => x.title === 'Smoke test request'), r.data.requests.length);

  /* ---- outbox proves the notifications ---- */
  r = await call('adm', ADMIN + '/api/outbox');
  check('outbox logged email + whatsapp attempts', r.data.outbox.length > 0, r.data.outbox.length);

  console.log('-'.repeat(50));
  console.log(`  ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('\nSMOKE TEST CRASHED:', e); process.exit(1); });
