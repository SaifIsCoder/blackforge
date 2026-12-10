'use strict';
try { process.loadEnvFile(); } catch (error) { if (error.code !== 'ENOENT') throw error; }

const { db, get, run, tx } = require('../src/db');
const { hashPassword } = require('../src/auth');

async function setup() {
  const username = process.env.PRIMARY_ADMIN_USER?.trim();
  const email = process.env.PRIMARY_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.PRIMARY_ADMIN_PASS;
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(username || '') || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '')
      || !password || password.length < 16 || password === 'ForgeMaster#2024') {
    throw new Error('Set PRIMARY_ADMIN_USER, PRIMARY_ADMIN_EMAIL, and a unique PRIMARY_ADMIN_PASS of at least 16 characters.');
  }
  const hash = hashPassword(password);
  const created = await tx(async () => {
    if (await get('SELECT id FROM users WHERE is_primary = 1')) return false;
    await run(
      "INSERT INTO users(username, email, pass_hash, role, is_primary, whatsapp) VALUES (?, ?, ?, 'admin', 1, ?)",
      username, email, hash, process.env.PRIMARY_ADMIN_WHATSAPP || ''
    );
    return true;
  });
  console.log(created ? 'Primary admin created.' : 'A primary admin already exists.');
}

setup().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());
