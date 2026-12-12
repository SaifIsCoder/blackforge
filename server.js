'use strict';
try { process.loadEnvFile(); } catch { /* no .env file - fine */ }

const express = require('express');
const path = require('path');
const fs = require('fs');

const { setting } = require('./src/db');
const { asyncRoute } = require('./src/util');
const A = require('./src/auth');
const authRoutes = require('./src/routes/auth');
const catalogRoutes = require('./src/routes/catalog');
const shopRoutes = require('./src/routes/shop');
const { router: communityRoutes } = require('./src/routes/community');
const customRoutes = require('./src/routes/custom');
const adminRoutes = require('./src/routes/admin');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');

/* The admin panel lives at a secret path. Nothing on the public site links to it,
   and every other URL under it 404s exactly like a typo would. */
const ADMIN_BASE = (process.env.ADMIN_PANEL_PATH || '/vault-7f3a91').replace(/\/+$/, '');
if (process.env.VERCEL && (!/^\/[a-z0-9-]+$/i.test(ADMIN_BASE) || ADMIN_BASE === '/vault-7f3a91' || ADMIN_BASE === '/api')) {
  throw new Error('Set ADMIN_PANEL_PATH to a custom path such as /vault- followed by a random string.');
}

app.disable('x-powered-by');
app.set('trust proxy', process.env.VERCEL || process.env.TRUST_PROXY === '1' ? 1 : false);
// Apply these even when an origin check or a body parser ends the request early.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(['/api', ADMIN_BASE], (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
app.use('/api/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '256kb' }));
app.use((req,res,next) => {
  if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.path !== '/api/payments/stripe/webhook') {
    const origin = req.get('origin');
    if (req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== req.protocol+'://'+req.get('host'))
        || (req.headers['content-length'] !== '0' && !req.is('application/json') && (req.headers['content-length'] || req.headers['transfer-encoding']))) return res.sendStatus(403);
  }
  next();
});
const smallBody = express.json({ limit: '64kb', inflate: false });
const uploadBody = express.json({ limit: process.env.VERCEL ? '4.25mb' : '36mb', inflate: false });
app.use((req,res,next) => {
  const upload = req.path.startsWith(ADMIN_BASE+'/api/') && /\/(file|images|deliveries)\/?$/.test(req.path);
  (upload ? uploadBody : smallBody)(req,res,next);
});

// Static assets do not need a remote session lookup.
app.use(['/api',ADMIN_BASE+'/api'],asyncRoute(A.attachUser));

/* ---------------- public API ---------------- */
function pluginAlias(req,res,next) {
  req.url = req.url.replace(/^\/plugins(?=[/?]|$)/,'/scripts');
  next();
}
app.get('/plugin.html',(req,res)=>res.sendFile(path.join(PUBLIC,'script.html')));
app.get('/plugins.html',(req,res)=>res.sendFile(path.join(PUBLIC,'scripts.html')));
app.get('/api/media/:id',asyncRoute(require('./src/media').image));
app.use('/api',pluginAlias);
app.use(ADMIN_BASE+'/api',pluginAlias);
app.use('/api/auth', authRoutes);
app.use('/api/community', communityRoutes);
app.use('/api/custom-requests', customRoutes);
app.use('/api', shopRoutes);
app.use('/api', catalogRoutes);

/* ---------------- hidden admin surface ---------------- */
app.get(ADMIN_BASE, (req, res) => {
  const html = fs.readFileSync(path.join(__dirname, 'private', 'dashboard.html'), 'utf8');
  res.type('html').send(html.replace('__ADMIN_BASE__', ADMIN_BASE));
});
app.use(ADMIN_BASE + '/api', adminRoutes);

/* ---------------- static site ---------------- */
app.use(express.static(PUBLIC, {
  extensions: ['html'],
  setHeaders(res, p) {
    if (/\.(svg|png|woff2?)$/.test(p)) res.setHeader('Cache-Control', 'public, max-age=604800');
  },
}));

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found.' });
  res.status(404).sendFile(path.join(PUBLIC, '404.html'));
});

app.use((err, req, res, next) => {
  if (err.status >= 400 && err.status < 500 && !res.headersSent) {
    return res.status(err.status).json({error:err.status===413?'Request too large.':'Invalid request.'});
  }
  console.error('[error]', err.name, err.code);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Something broke on our side. Try again.' });
});

if (require.main === module) {
  setting('site_name').then((name) => {
    app.listen(PORT, () => {
      console.log(`  ${name} is live`);
      console.log(`  Shop         http://localhost:${PORT}`);
      console.log(`  Admin panel  http://localhost:${PORT}${ADMIN_BASE}`);
    });
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = app;
