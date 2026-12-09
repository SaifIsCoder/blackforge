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
    currency_symbol: await setting('currency_symbol'),
    sla_hours: Number(await setting('payment_window_hours')) || 24,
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
  const budget = Math.max(0, Math.round(Number(req.body.budget) * 100) || 0);

  if (title.length < 4) return res.status(400).json({ error: 'Give your request a clear title.' });
  if (description.length < 30) {
    return res.status(400).json({ error: 'Describe the script in at least 30 characters so we can quote it properly.' });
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

  const sym = await setting('currency_symbol') || '$';
  const body = [
    `NEW CUSTOM SCRIPT REQUEST  -  ${ref}`,
    '',
    `From      : ${req.user.username} <${req.user.email}>`,
    `Contact   : ${contact}`,
    `Title     : ${title}`,
    `Type      : ${category}  |  ${platform}  |  MC ${mcVersion}`,
    `Budget    : ${budget ? sym + (budget / 100).toFixed(2) : 'open'}`,
    `Deadline  : ${deadline || 'flexible'}`,
    '',
    'Brief:',
    description,
    '',
    'Reply from the admin dashboard -> Custom Requests.',
  ].join('\n');

  const fanout = await N.alertAdmins(`[BlockForge] Custom request ${ref} - ${title}`, body, '/custom.html');
  await N.notifyUser(req.user.id, 'custom', 'Request received - ' + ref,
    'Our team has your brief and will come back with a quote.', '/custom.html#mine');
  await audit(req.user, 'custom.created', ref, { title, fanout });

  res.json({ ref, notified: fanout, message: 'Your brief is with the team. Expect a quote by email.' });
}));

router.get('/mine', A.requireAuth, U.asyncRoute(async (req, res) => {
  res.json({
    requests: await all(
      `SELECT ref, title, category, platform, mc_version, budget_cents, deadline, description,
              status, quote_cents, admin_note, created_at
       FROM custom_requests WHERE user_id = ? ORDER BY id DESC`,
      req.user.id
    ),
  });
}));

module.exports = router;
