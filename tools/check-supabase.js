'use strict';

async function check() {
  const required = ['SUPABASE_DB_URL', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY'];
  const missing = required.filter((name) => !process.env[name]?.trim() || process.env[name].startsWith('REPLACE_'));
  if (missing.length) throw new Error(`Fill in ${missing.join(', ')} in .env.supabase.`);

  const { schemaName,environment } = require('../src/environment');
  if(environment!=='test') throw new Error('Storage checks require a dedicated test profile.');
  const { db, get, tx } = require('../src/db');
  try {
    const schema = await tx(() => get(`
      SELECT current_schema() AS name,
             to_regclass('orders') IS NOT NULL AS orders_ready,
             to_regclass('entitlements') IS NOT NULL AS entitlements_ready
    `));
    if (schema.name !== schemaName || !schema.orders_ready || !schema.entitlements_ready) {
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
