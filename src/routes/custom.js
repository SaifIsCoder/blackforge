'use strict';
const express = require('express');
const { all, get, run, setting, audit } = require('../db');
const A = require('../auth');
const U = require('../util');
const N = require('../notify');

const router = express.Router();

const CATEGORIES = ['plugin', 'datapack', 'skript', 'mod', 'bot', 'website', 'other'];
const PLATFORMS = ['Paper / Spigot', 'Purpur', 'Fabric', 'Forge', 'Velocity / BungeeCord', 'Bedrock (Nukkit)', 'Not sure'];

router.get('/options', U.asyncRoute(async (req, res) => {
  res.json({
    categories: CATEGORIES,
    platforms: PLATFORMS,
    currency_symbol: require('../environment').STRIPE_TEST_MODE?'$':await setting('currency_symbol'),
  });
}));

router.post('/', A.requireAuth, U.asyncRoute(async (req, res) => {
  const title = U.clean(req.body.title, 120);
  const description = U.clean(req.body.description, 4000);
  const category = CATEGORIES.includes(U.clean(req.body.category, 20)) ? U.clean(req.body.category, 20) : 'plugin';
  const platform = PLATFORMS.includes(U.clean(req.body.platform, 40)) ? U.clean(req.body.platform, 40) : PLATFORMS[0];
  const mcVersion = U.clean(req.body.mc_version, 20) || '1.21';
  const deadline = U.clean(req.body.deadline, 40);
  const contact = U.clean(req.body.contact, 120) || req.user.email;
  const budget = U.priceCents(req.body.budget === '' ? 0 : req.body.budget ?? 0);

  if (!Number.isSafeInteger(budget)||budget>2147483647) return res.status(400).json({error:"Invalid budget."});
  if (title.length < 4) return res.status(400).json({ error: 'Give your request a clear title.' });
  if (description.length < 30) {
    return res.status(400).json({ error: 'Describe the plugin in at least 30 characters so we can quote it properly.' });
  }
  if (!await A.throttle('custom:' + req.user.id, 5, 3600000)) {
    return res.status(429).json({ error: 'You have sent several requests already. Give us a chance to answer them.' });
  }

  const ref = U.makeRef('REQ');
  await run(
    `INSERT INTO custom_requests(ref, user_id, contact, title, category, platform, mc_version, budget_cents, deadline, description)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
    ref, req.user.id, contact, title, category, platform, mcVersion, budget, deadline, description
  );

  const fanout=await N.alertAdmins('New custom request', 'Open the private request inbox.', '/custom.html');
  await N.notifyUser(req.user.id, 'custom', 'Request received - ' + ref,
    'Our team has your brief and will come back with a quote.', '/custom.html#mine');
  await audit(req.user, 'custom.created', ref, { fanout });

  res.json({ ref, notified: fanout, message: 'Your brief is with the team. Check your request inbox.' });
}));

router.use(require('./requests')(false));
module.exports=router;
