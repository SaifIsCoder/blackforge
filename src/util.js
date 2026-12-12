'use strict';
const crypto = require('crypto');
const { all, get, run } = require('./db');

const clean = (s, max = 2000) => String(s == null ? '' : s).trim().slice(0, max);
const slugify = (s) =>
  clean(s, 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'script';

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeRef(prefix) {
  let s = '';
  const bytes = crypto.randomBytes(8);
  for (const b of bytes) s += REF_ALPHABET[b % REF_ALPHABET.length];
  return `${prefix}-${s.slice(0, 4)}-${s.slice(4, 8)}`;
}

const money = (cents, sym = '$') => sym + (cents / 100).toFixed(2);

/* Sales expire on their own: flip the flag once the window closes. */
async function expireSales() {
  await run("UPDATE scripts SET on_sale = 0 WHERE on_sale = 1 AND sale_ends IS NOT NULL AND sale_ends <= datetime('now')");
}

function isOnSale(s) {
  return !!(s.on_sale && s.sale_cents != null && s.sale_cents < s.price_cents &&
    (!s.sale_ends || s.sale_ends > new Date().toISOString().slice(0,19).replace('T',' ')));
}
function effectivePrice(s) {
  return isOnSale(s) ? s.sale_cents : s.price_cents;
}

/* Hide the address, keep the identity: t****a@gmail.com */
function maskEmail(email) {
  const [name, domain] = String(email || '').split('@');
  if (!domain) return '***';
  const head = name.slice(0, 1);
  const tail = name.length > 2 ? name.slice(-1) : '';
  return `${head}${'*'.repeat(Math.max(3, name.length - 2))}${tail}@${domain}`;
}

// Keep catalog queries bounded regardless of the number of plugins on a page.
async function scriptRows(rows) {
  if (!rows.length) return [];
  const ids=rows.map(s=>s.id);
  const filter='script_id IN ('+ids.map(()=>'?').join(',')+')';
  const [stats,images,features]=await Promise.all([
    all(`SELECT script_id,COUNT(*) n,AVG(rating) avg FROM reviews WHERE hidden=0 AND ${filter} GROUP BY script_id`,...ids),
    all(`SELECT script_id,id,alt FROM plugin_images WHERE ${filter} ORDER BY position,id`,...ids),
    all(`SELECT script_id,icon,title,body FROM features WHERE ${filter} ORDER BY sort,id`,...ids),
  ]);
  const extras=new Map(ids.map(id=>[id,{rating:0,review_count:0,images:[],features:[]}]));
  for(const row of stats) Object.assign(extras.get(row.script_id),{rating:Math.round(row.avg*10)/10,review_count:row.n});
  for(const {script_id,...image} of images) extras.get(script_id).images.push(image);
  for(const {script_id,...feature} of features) extras.get(script_id).features.push(feature);
  return rows.map(s=>formatScript(s,extras.get(s.id)));
}

async function scriptRow(s,extra={}) {
  if(!s) return null;
  return {...(await scriptRows([s]))[0],...extra};
}

// The caller aliases scripts as s and binds the signed-in customer ID.
const shoppingFields=`
  EXISTS(SELECT 1 FROM entitlements e WHERE e.user_id=? AND e.script_id=s.id
    AND ${require('./settlement').validEntitlement}) AS owned,
  EXISTS(SELECT 1 FROM entitlements e WHERE e.user_id=? AND e.script_id=s.id) AS entitlement,
  EXISTS(SELECT 1 FROM cart_items c WHERE c.user_id=? AND c.script_id=s.id) AS in_cart,
  (SELECT o.ref FROM orders o JOIN order_items i ON i.order_id=o.id
    WHERE o.user_id=? AND i.script_id=s.id AND o.status='awaiting_payment'
      AND o.order_type='plugin' AND o.payment_provider='stripe' AND o.payment_environment='test'
    ORDER BY o.id DESC LIMIT 1) AS pending_ref`;
const shoppingArgs=id=>[id,id,id,id];

function formatScript(s, extra) {
  const sale = isOnSale(s);
  return {
    id: s.id,
    slug: s.slug,
    title: s.title,
    tagline: s.tagline,
    description: s.description,
    install_notes: s.install_notes,
    category: s.category,
    platform: s.platform,
    version: s.version,
    mc_versions: s.mc_versions,
    icon: s.icon,
    rarity: s.rarity,
    featured: !!s.featured,
    active: !!s.active,
    downloads: s.downloads,
    price_cents: s.price_cents,
    sale_cents: s.sale_cents,
    on_sale: sale,
    sale_ends: s.sale_ends,
    price_now: effectivePrice(s),
    discount_pct: sale ? Math.round((1 - s.sale_cents / s.price_cents) * 100) : 0,
    ...(s.owned===undefined?{}:{
      owned:!!s.owned, locked_for_you:!!s.entitlement&&!s.owned,
      pending_ref:s.pending_ref, in_cart:!!s.in_cart,
    }),
    created_at: s.created_at,
    updated_at: s.updated_at,
    ...extra,
  };
}

/* #tags out of free text, lowercased, deduped. */
function extractTags(body) {
  const found = String(body || '').match(/#[a-z0-9_]{2,24}/gi) || [];
  return [...new Set(found.map((t) => t.slice(1).toLowerCase()))].slice(0, 8);
}

async function ownsScript(userId, scriptId) {
  if (!userId) return false;
  return !!await get(`SELECT 1 FROM entitlements e WHERE e.user_id=? AND e.script_id=?
    AND ${require('./settlement').validEntitlement}`, userId, scriptId);
}

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function priceCents(value) {
  if(!['string','number'].includes(typeof value) || !/^(?:\d+|\d*\.\d{1,2})$/.test(String(value))) return NaN;
  return Math.round(Number(value)*100);
}

module.exports = {
  scriptRows, shoppingFields, shoppingArgs,
  priceCents,
  clean, slugify, makeRef, money, expireSales, isOnSale, effectivePrice,
  maskEmail, scriptRow, extractTags, ownsScript, asyncRoute,
};
