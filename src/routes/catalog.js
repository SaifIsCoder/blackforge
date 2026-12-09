'use strict';
const express = require('express');
const { all, get, run, setting, paymentMethods } = require('../db');
const A = require('../auth');
const U = require('../util');

const router = express.Router();

router.get('/config', (req, res) => {
  res.json({
    site_name: setting('site_name'),
    site_tagline: setting('site_tagline'),
    currency_symbol: setting('currency_symbol'),
    payment_window_hours: Number(setting('payment_window_hours')) || 24,
    support_channel: setting('support_channel'),
  });
});

router.get('/categories', (req, res) => {
  res.json({
    categories: all(
      'SELECT category, COUNT(*) n FROM scripts WHERE active = 1 GROUP BY category ORDER BY n DESC'
    ),
  });
});

router.get('/stats', (req, res) => {
  res.json({
    scripts: get('SELECT COUNT(*) n FROM scripts WHERE active = 1').n,
    customers: get("SELECT COUNT(*) n FROM users WHERE role = 'customer'").n,
    deliveries: get("SELECT COUNT(*) n FROM orders WHERE status = 'paid'").n,
    downloads: get('SELECT COALESCE(SUM(downloads), 0) n FROM scripts').n,
    reviews: get('SELECT COUNT(*) n FROM reviews WHERE hidden = 0').n,
    avg_rating: Math.round((get('SELECT COALESCE(AVG(rating), 0) a FROM reviews WHERE hidden = 0').a) * 10) / 10,
  });
});

router.get('/scripts', (req, res) => {
  U.expireSales();
  const q = U.clean(req.query.q, 60).toLowerCase();
  const cat = U.clean(req.query.category, 40);
  const sort = U.clean(req.query.sort, 20) || 'featured';
  const onlySale = req.query.sale === '1';

  let sql = 'SELECT * FROM scripts WHERE active = 1';
  const params = [];
  if (cat && cat !== 'all') { sql += ' AND category = ?'; params.push(cat); }
  if (onlySale) sql += ' AND on_sale = 1 AND sale_cents IS NOT NULL';
  if (q) {
    sql += ' AND (lower(title) LIKE ? OR lower(tagline) LIKE ? OR lower(description) LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const order = {
    featured: ' ORDER BY featured DESC, downloads DESC, id DESC',
    newest: ' ORDER BY id DESC',
    price_low: ' ORDER BY COALESCE(CASE WHEN on_sale = 1 THEN sale_cents END, price_cents) ASC',
    price_high: ' ORDER BY COALESCE(CASE WHEN on_sale = 1 THEN sale_cents END, price_cents) DESC',
    popular: ' ORDER BY downloads DESC',
  }[sort] || ' ORDER BY featured DESC, id DESC';

  const rows = all(sql + order, ...params).map((s) => U.scriptRow(s));
  if (req.user) {
    for (const r of rows) r.owned = U.ownsScript(req.user.id, r.id);
  }
  res.json({ scripts: rows });
});

router.get('/sales', (req, res) => {
  U.expireSales();
  const rows = all(
    `SELECT * FROM scripts
     WHERE active = 1 AND on_sale = 1 AND sale_cents IS NOT NULL AND sale_cents < price_cents
       AND (sale_ends IS NULL OR sale_ends > datetime('now'))
     ORDER BY (1.0 * sale_cents / price_cents) ASC`
  ).map((s) => U.scriptRow(s));
  res.json({ scripts: rows, saved_total: rows.reduce((a, s) => a + (s.price_cents - s.price_now), 0) });
});

router.get('/scripts/:slug', (req, res) => {
  U.expireSales();
  const s = get('SELECT * FROM scripts WHERE slug = ? AND active = 1', req.params.slug);
  if (!s) return res.status(404).json({ error: 'Script not found.' });

  const reviews = all(
    `SELECT r.rating, r.body, r.created_at, u.username, u.skin
     FROM reviews r JOIN users u ON u.id = r.user_id
     WHERE r.script_id = ? AND r.hidden = 0 ORDER BY r.id DESC LIMIT 25`,
    s.id
  );
  const related = all(
    'SELECT * FROM scripts WHERE active = 1 AND category = ? AND id != ? ORDER BY downloads DESC LIMIT 3',
    s.category, s.id
  ).map((x) => U.scriptRow(x));

  const out = U.scriptRow(s, { reviews, related });
  out.owned = req.user ? U.ownsScript(req.user.id, s.id) : false;
  out.locked_for_you = req.user
    ? !!get('SELECT locked FROM entitlements WHERE user_id = ? AND script_id = ? AND locked = 1', req.user.id, s.id)
    : false;
  out.in_cart = req.user
    ? !!get('SELECT 1 FROM cart_items WHERE user_id = ? AND script_id = ?', req.user.id, s.id)
    : false;
  out.can_review = req.user ? out.owned && !get('SELECT 1 FROM reviews WHERE user_id = ? AND script_id = ?', req.user.id, s.id) : false;
  res.json({ script: out });
});

router.post('/scripts/:slug/reviews', A.requireAuth, (req, res) => {
  const s = get('SELECT * FROM scripts WHERE slug = ?', req.params.slug);
  if (!s) return res.status(404).json({ error: 'Script not found.' });
  if (!U.ownsScript(req.user.id, s.id)) {
    return res.status(403).json({ error: 'Only verified buyers can review this script.' });
  }
  const rating = Math.max(1, Math.min(5, Number(req.body.rating) || 0));
  const body = U.clean(req.body.body, 800);
  if (!rating) return res.status(400).json({ error: 'Pick a rating from 1 to 5.' });
  run(
    `INSERT INTO reviews(user_id, script_id, rating, body) VALUES(?,?,?,?)
     ON CONFLICT(user_id, script_id) DO UPDATE SET rating = excluded.rating, body = excluded.body`,
    req.user.id, s.id, rating, body
  );
  res.json({ ok: true });
});

/* Trust wall: real activity, usernames only, addresses masked. */
router.get('/social-proof', (req, res) => {
  const purchases = all(
    `SELECT u.username, u.email, u.skin, s.title, s.slug, s.icon, o.verified_at AS at
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     JOIN users u ON u.id = o.user_id
     JOIN scripts s ON s.id = oi.script_id
     WHERE o.status = 'paid'
     ORDER BY o.verified_at DESC, o.id DESC LIMIT 12`
  ).map((r) => ({
    username: r.username, email_masked: U.maskEmail(r.email), skin: r.skin,
    title: r.title, slug: r.slug, icon: r.icon, at: r.at, type: 'purchase',
  }));

  const reviews = all(
    `SELECT u.username, u.email, u.skin, s.title, s.slug, s.icon, r.rating, r.body, r.created_at AS at
     FROM reviews r JOIN users u ON u.id = r.user_id JOIN scripts s ON s.id = r.script_id
     WHERE r.hidden = 0 ORDER BY r.id DESC LIMIT 12`
  ).map((r) => ({
    username: r.username, email_masked: U.maskEmail(r.email), skin: r.skin,
    title: r.title, slug: r.slug, icon: r.icon, rating: r.rating,
    body: r.body, at: r.at, type: 'review',
  }));

  res.json({ purchases, reviews });
});

router.get('/payment-methods', (req, res) => {
  res.json({ methods: paymentMethods().map(({ id, label, icon }) => ({ id, label, icon })) });
});

module.exports = router;
