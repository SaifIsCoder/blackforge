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
  return !!(s.on_sale && s.sale_cents != null && s.sale_cents < s.price_cents);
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

async function scriptRow(s, extra = {}) {
  if (!s) return null;
  const stats = await get(
    'SELECT COUNT(*) n, COALESCE(AVG(rating), 0) avg FROM reviews WHERE script_id = ? AND hidden = 0',
    s.id
  );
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
    rating: Math.round(stats.avg * 10) / 10,
    review_count: stats.n,
    features: await all('SELECT icon, title, body FROM features WHERE script_id = ? ORDER BY sort, id', s.id),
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
  const e = await get('SELECT locked FROM entitlements WHERE user_id = ? AND script_id = ?', userId, scriptId);
  return !!e && !e.locked;
}

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = {
  clean, slugify, makeRef, money, expireSales, isOnSale, effectivePrice,
  maskEmail, scriptRow, extractTags, ownsScript, asyncRoute,
};
