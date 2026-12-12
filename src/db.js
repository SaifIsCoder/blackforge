'use strict';
const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('node:async_hooks');
const { pathToFileURL } = require('node:url');
const { createClient } = require('@libsql/client');
const { createPostgres } = require('./postgres');

const { migrate } = require('./migrations');
const { SAFEPAY_SANDBOX, STRIPE_TEST_MODE, environment, schemaName, directory } = require('./environment');
const DATA_DIR = path.join(__dirname, '..', 'data', directory);
const STORAGE_DIR = directory ? DATA_DIR : path.join(__dirname, '..', 'storage');
const postgresUrl = process.env.SUPABASE_DB_URL;
const remoteDatabase = Boolean(postgresUrl);
if (!remoteDatabase) fs.mkdirSync(DATA_DIR, { recursive: true });
const db = postgresUrl
  ? createPostgres(postgresUrl, schemaName)
  : createClient({ url: pathToFileURL(path.join(DATA_DIR, 'blockforge.db')).href });
const transactions = new AsyncLocalStorage();

/* ---------- tiny query helpers ---------- */
let initialization;
function initialize() {
  initialization ??= migrate(db, remoteDatabase, environment).catch((error) => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}
async function execute(sql, args) {
  const transaction = transactions.getStore();
  if (!transaction) await initialize();
  return (transaction || db).execute({ sql, args });
}
async function all(sql, ...args) {
  return (await execute(sql, args)).rows;
}
async function get(sql, ...args) {
  return (await all(sql, ...args))[0];
}
async function run(sql, ...args) {
  const { rowsAffected, lastInsertRowid } = await execute(sql, args);
  return { changes: rowsAffected, lastInsertRowid };
}
async function commitTransaction(fn) {
  await initialize();
  const transaction = await db.transaction('write');
  try {
    const result = await transactions.run(transaction, fn);
    await transaction.commit();
    return result;
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {
      // Preserve the original failure if the remote transaction is already closed.
    }
    throw error;
  } finally {
    transaction.close();
  }
}

async function tx(fn) {
  if (transactions.getStore()) return fn();
  for (let attempt = 0; ; attempt++) {
    try {
      return await commitTransaction(fn);
    } catch (error) {
      if (attempt>=3 || !['40001','40P01','SQLITE_BUSY','SQLITE_BUSY_SNAPSHOT'].includes(error.code)) throw error;
      await new Promise(resolve=>setTimeout(resolve,20*(attempt+1)));
    }
  }
}

/* ---------- settings ---------- */
const DEFAULT_SETTINGS = {
  site_name: 'BlockForge',
  site_tagline: 'Premium Minecraft plugins, forged block by block.',
  currency: SAFEPAY_SANDBOX ? 'PKR' : 'USD',
  currency_symbol: SAFEPAY_SANDBOX ? 'PKR ' : '$',
  notify_emails: '',
  notify_whatsapp: '',
  whatsapp_provider: 'none',       // none | callmebot | meta | twilio
  smtp_host: '', smtp_port: '587', smtp_user: '', smtp_pass: '', smtp_from: '',
};

async function setting(key, fallback) {
  const row = await get('SELECT value FROM settings WHERE key = ?', key);
  if (row) return row.value;
  if (key in DEFAULT_SETTINGS) return DEFAULT_SETTINGS[key];
  return fallback === undefined ? '' : fallback;
}
async function setSetting(key, value) {
  await run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
}
async function selectedSettings(keys) {
  const values=Object.fromEntries(keys.map(key=>[key,DEFAULT_SETTINGS[key]??'']));
  const rows=await all(`SELECT key,value FROM settings WHERE key IN (${keys.map(()=>'?').join(',')})`,...keys);
  for(const row of rows) values[row.key]=row.value;
  return values;
}
async function allSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of await all('SELECT key, value FROM settings')) out[r.key] = r.value;
  return out;
}
async function audit(actor, action, target, meta) {
  await run(
    'INSERT INTO audit_log(actor_id, actor_name, action, target, meta) VALUES(?,?,?,?,?)',
    actor ? actor.id : null, actor ? actor.username : 'system', action, String(target || ''),
    typeof meta === 'string' ? meta : JSON.stringify(meta || {})
  );
}

module.exports = { db, all, get, run, tx, setting, selectedSettings, setSetting, allSettings, audit, remoteDatabase, STORAGE_DIR, SAFEPAY_SANDBOX, STRIPE_TEST_MODE };
