'use strict';
/* Notification fan-out: e-mail (SMTP) + WhatsApp (CallMeBot / Meta Cloud / Twilio).
   Every message is written to the `outbox` table first, so the admin dashboard can
   prove what was dispatched even when no provider is configured (dry-run mode). */
const nodemailer = require('nodemailer');
const { all, get, run, setting } = require('./db');

const env = process.env;
const { environment } = require('./environment');
let transporter = null;
let transporterKey = '';

async function smtpConfig() {
  return {
    host: env.SMTP_HOST || await setting('smtp_host'),
    port: Number(env.SMTP_PORT || await setting('smtp_port') || 587),
    user: env.SMTP_USER || await setting('smtp_user'),
    pass: env.SMTP_PASS || await setting('smtp_pass'),
    from: env.SMTP_FROM || await setting('smtp_from') || 'BlockForge <no-reply@blockforge.local>',
  };
}

async function getTransport() {
  const c = await smtpConfig();
  if (!c.host || !c.user) return null;
  const key = `${c.host}:${c.port}:${c.user}`;
  if (transporter && transporterKey === key) return transporter;
  transporter = nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.port === 465,
    auth: { user: c.user, pass: c.pass },
  });
  transporterKey = key;
  return transporter;
}

async function queue(channel, target, subject, body) {
  const { id } = await get(
    'INSERT INTO outbox(channel, target, subject, body, status) VALUES(?,?,?,?,?) RETURNING id',
    channel, String(target || ''), subject || '', body || '', 'queued'
  );
  return id;
}
async function mark(id, status, error) {
  await run("UPDATE outbox SET status = ?, error = ?, sent_at = datetime('now') WHERE id = ?",
    status, error ? String(error).slice(0, 400) : '', id);
}

async function sendEmail(to, subject, text, html) {
  if (!to) return;
  const id = await queue('email', to, subject, text);
  if (environment === 'test') return mark(id, 'simulated', 'Isolated test');
  const t = await getTransport();
  if (!t) { await mark(id, 'simulated', 'No SMTP configured - logged only'); return; }
  try {
    await t.sendMail({ from: (await smtpConfig()).from, to, subject, text, html: html || undefined });
    await mark(id, 'sent', '');
  } catch (e) {
    await mark(id, 'failed', e.message);
  }
}

async function sendWhatsApp(to, text) {
  if (!to) return;
  const id = await queue('whatsapp', to, '', text);
  if (environment === 'test') return mark(id, 'simulated', 'Isolated test');
  const provider = (env.WHATSAPP_PROVIDER || await setting('whatsapp_provider') || 'none').toLowerCase();
  const num = String(to).replace(/[^\d+]/g, '');
  try {
    if (provider === 'callmebot') {
      const key = env.CALLMEBOT_KEY || await setting('callmebot_key');
      if (!key) throw new Error('CALLMEBOT_KEY missing');
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(num)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(key)}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      await mark(id, 'sent', '');
    } else if (provider === 'meta') {
      const token = env.META_WA_TOKEN, phoneId = env.META_WA_PHONE_ID;
      if (!token || !phoneId) throw new Error('META_WA_TOKEN / META_WA_PHONE_ID missing');
      const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: num.replace(/^\+/, ''), type: 'text', text: { body: text } }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
      await mark(id, 'sent', '');
    } else if (provider === 'twilio') {
      const sid = env.TWILIO_SID, tok = env.TWILIO_TOKEN, from = env.TWILIO_WA_FROM;
      if (!sid || !tok || !from) throw new Error('TWILIO_SID / TWILIO_TOKEN / TWILIO_WA_FROM missing');
      const body = new URLSearchParams({ From: `whatsapp:${from}`, To: `whatsapp:${num}`, Body: text });
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${sid}:${tok}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
      await mark(id, 'sent', '');
    } else {
      await mark(id, 'simulated', 'No WhatsApp provider configured - logged only');
    }
  } catch (e) {
    await mark(id, 'failed', e.message);
  }
}

/* In-app bell notification. */
async function notifyUser(userId, kind, title, body, link) {
  await run('INSERT INTO notifications(user_id, kind, title, body, link) VALUES(?,?,?,?,?)',
    userId, kind, title, body || '', link || '');
}

async function adminTargets() {
  const admins = await all("SELECT username, email, whatsapp FROM users WHERE role='admin' AND banned=0");
  const emails = new Set(admins.map((a) => a.email).filter(Boolean));
  const phones = new Set(admins.map((a) => a.whatsapp).filter(Boolean));
  for (const e of String(await setting('notify_emails') || '').split(/[,\s]+/)) if (e) emails.add(e);
  for (const p of String(await setting('notify_whatsapp') || '').split(/[,\s]+/)) if (p) phones.add(p);
  return { admins, emails: [...emails], phones: [...phones] };
}

/* Fan out one alert to every admin: e-mail + WhatsApp + in-app bell. */
async function alertAdmins(subject, text, link) {
  const { admins, emails, phones } = await adminTargets();
  for (const a of await all("SELECT id FROM users WHERE role='admin' AND banned=0")) {
    await notifyUser(a.id, 'admin', subject, text.split('\n')[0], link || '/');
  }
  const html = `<pre style="font:14px/1.5 ui-monospace,Consolas,monospace">${text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`;
  await Promise.all([
    ...emails.map((e) => sendEmail(e, subject, text, html)),
    ...phones.map((p) => sendWhatsApp(p, `${subject}\n\n${text}`)),
  ]);
  return { emails: emails.length, phones: phones.length, admins: admins.length };
}

module.exports = { sendEmail, sendWhatsApp, notifyUser, alertAdmins, adminTargets, smtpConfig };
