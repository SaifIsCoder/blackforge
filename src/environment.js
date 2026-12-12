'use strict';

function resolveEnvironment(env) {
  for (const key of ['SAFEPAY_SANDBOX', 'STRIPE_TEST_MODE']) {
    if (env[key] != null && !['0', '1'].includes(env[key])) throw new Error('Invalid ' + key);
  }
  const SAFEPAY_SANDBOX = env.SAFEPAY_SANDBOX === '1';
  const STRIPE_TEST_MODE = env.STRIPE_TEST_MODE === '1';
  if (SAFEPAY_SANDBOX && STRIPE_TEST_MODE) throw new Error('Enable one payment sandbox at a time.');
  const sandbox = STRIPE_TEST_MODE || SAFEPAY_SANDBOX;
  const remote = env.SUPABASE_DB_URL || env.SUPABASE_URL || env.BLOB_READ_WRITE_TOKEN || env.VERCEL;
  const environment = env.BLOCKFORGE_ENV || (env.NODE_ENV === 'test' || sandbox ? 'test' : 'development');
  if (!['test', 'production', 'development'].includes(environment)
      || (remote && (!env.BLOCKFORGE_ENV || environment === 'development'))
      || (env.VERCEL_ENV === 'preview' && environment !== 'test')
      || ((env.NODE_ENV === 'test' || sandbox) && environment !== 'test')
      || (env.NODE_ENV === 'production' && !env.BLOCKFORGE_ENV)
      || (environment === 'production' && !env.SUPABASE_DB_URL)
      || (env.VERCEL && !env.SUPABASE_DB_URL)) {
    throw new Error('Invalid isolation settings. Set BLOCKFORGE_ENV=test or production and use a dedicated database.');
  }
  if (/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || '')) throw new Error('Live checkout is disabled.');
  const directory = STRIPE_TEST_MODE ? 'stripe-test' : SAFEPAY_SANDBOX ? 'safepay-sandbox'
    : environment === 'test' ? 'test' : '';
  const schemaName = directory ? 'blackforge_' + directory.replace('-', '_') : 'blackforge';
  const namespace = SAFEPAY_SANDBOX ? 'sandbox' : directory || 'store';
  return { environment, schemaName, directory, namespace, SAFEPAY_SANDBOX, STRIPE_TEST_MODE };
}

module.exports = { resolveEnvironment, ...resolveEnvironment(process.env) };
