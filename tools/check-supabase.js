'use strict';

async function check() {
  const required = ['SUPABASE_DB_URL', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY'];
  const missing = required.filter((name) => !process.env[name]?.trim() || process.env[name].startsWith('REPLACE_'));
  if (missing.length) throw new Error(`Fill in ${missing.join(', ')} in .env.supabase.`);

  const { db, get, tx } = require('../src/db');
  try {
    const schema = await tx(() => get(`
      SELECT current_schema() AS name,
             to_regclass('blackforge.orders') IS NOT NULL AS orders_ready,
             to_regclass('blackforge.entitlements') IS NOT NULL AS entitlements_ready
    `));
    if (schema.name !== 'blackforge' || !schema.orders_ready || !schema.entitlements_ready) {
      throw new Error('The Blackforge PostgreSQL schema is incomplete.');
    }
    console.log('PASS PostgreSQL connection, transaction, and Blackforge schema.');

    const { checkSupabaseStorage } = require('../src/files');
    await checkSupabaseStorage();
    console.log('PASS private Supabase Storage upload, lookup, download, and cleanup.');
  } finally {
    await db.close();
  }
}

check().catch((error) => {
  console.error(`Supabase check failed. ${error.message}`);
  process.exitCode = 1;
});
