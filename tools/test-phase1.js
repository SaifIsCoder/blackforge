'use strict';
// Never import the application in this process or forward database/storage credentials.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const net = require('node:net');
const root = path.resolve(__dirname, '..');

async function main() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'blockforge-test-'));
  const env = { NODE_ENV: 'test', BLOCKFORGE_ENV: 'test', NODE_PATH: path.join(root, 'node_modules') };
  for (const key of ['SystemRoot','TEMP','TMP','PATH','HOME','USERPROFILE','LANG','CHROME_PATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const options = { env, cwd, windowsHide: true, stdio: 'inherit' };
  const pgBin = process.env.PG_BIN;
  const pg = (cmd, ...args) => execFileSync(path.join(pgBin, cmd), args, options);
  let started = false;
  try {
    for (const name of ['src', 'public', 'private', 'server.js','tools/smoke.js','tools/fixture.js','tools/workflows.js','tools/project-cases.js','tools/project-ui.js','tools/stripe-session-cases.js','tools/phase1-cases.js']) {
      fs.cpSync(path.join(root, name), path.join(cwd, name), { recursive: true });
    }
    const run = (...args) => execFileSync(process.execPath, args, options);
    Object.assign(env,{STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',STRIPE_RETURN_ORIGIN:'http://localhost'});
    const suite = () => {
      run('tools/phase1-cases.js');
      for (const flag of ['STRIPE_TEST_MODE','SAFEPAY_SANDBOX']) {
        env[flag] = '1';
        run('tools/phase1-cases.js','hosted');
        delete env[flag];
      }
    };
    suite();
    function restoreCopy(folder, suffix) {
      const target=path.join(cwd,folder);
      const backup=target+'-'+suffix;
      fs.renameSync(target,backup);
      fs.cpSync(backup,target,{recursive:true});
    }
    env.STRIPE_TEST_MODE='1';
    run('tools/phase1-cases.js','storage');
    run('tools/phase1-cases.js','snapshot');
    restoreCopy('data','backup');
    run('tools/phase1-cases.js','restore');
    fs.renameSync(path.join(cwd,'data'),path.join(cwd,'legacy-fixture'));
    env.STRIPE_TEST_MODE='1';
    execFileSync(process.execPath,['src/seed.js'],{...options,stdio:['ignore','ignore','inherit']});
    run('tools/phase1-cases.js', 'smoke');
    delete env.STRIPE_TEST_MODE;
    if (!pgBin) {
      if (process.argv.includes('--postgres')) throw new Error('Set PG_BIN to a local PostgreSQL bin directory.');
      console.log('PostgreSQL skipped. Set PG_BIN to run both engines.');
      return;
    }
    const password = randomUUID();
    fs.writeFileSync(path.join(cwd,'pw'), password + '\n', { mode: 0o600 });
    const port = await new Promise((resolve,reject) => {
      const socket = net.createServer().on('error', reject);
      socket.listen(0,'127.0.0.1', () => {
        const selected = socket.address().port;
        socket.close(() => resolve(selected));
      });
    });
    pg('initdb','-D','cluster','-U','tester','--pwfile=pw','-A','scram-sha-256','--no-locale','-E','UTF8');
    const start=()=>pg('pg_ctl','-D','cluster','-l','pg.log','-o',`-h 127.0.0.1 -p ${port} -k ""`,'-w','start');
    start();
    started = true;
    env.SUPABASE_DB_URL = `postgresql://tester:${password}@127.0.0.1:${port}/postgres`;
    suite();
    env.STRIPE_TEST_MODE='1';
    run('tools/phase1-cases.js','smoke');
    run('tools/phase1-cases.js','snapshot');
    pg('pg_ctl','-D','cluster','-m','fast','-w','stop');
    started=false;
    restoreCopy('cluster','backup');
    restoreCopy('data','pg-backup');
    start();
    started=true;
    run('tools/phase1-cases.js','restore');
  } finally {
    if (started) pg('pg_ctl','-D','cluster','-m','fast','-w','stop');
    // Windows can hold a cluster handle briefly after pg_ctl returns.
    await fs.promises.rm(cwd, { recursive:true, force:true, maxRetries:10,retryDelay:200 });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
