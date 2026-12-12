'use strict';
// Inspect the standalone output without starting the server or loading credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.vercel', 'output');
const fn = path.join(output, 'functions', 'api', 'index.func');
const read = file => fs.readFileSync(file);
const json = file => JSON.parse(read(file));

function files(dir) {
  const result = [];
  for (const name of fs.readdirSync(dir, { recursive: true })) {
    const stat = fs.lstatSync(path.join(dir, name));
    assert.ok(!stat.isSymbolicLink(), 'Expected standalone output, found link ' + name);
    if (stat.isFile()) result.push(name.split(path.sep).join('/'));
  }
  return result.sort();
}

assert.ok(fs.existsSync(output), 'Run vercel build --prod --standalone first.');
const config = json(path.join(output, 'config.json'));
const manifest = json(path.join(fn, '.vc-config.json'));
assert.equal(json(path.join(output, 'builds.json')).target, 'production');
assert.equal(config.version, 3);
assert.equal(manifest.runtime, 'nodejs24.x');
assert.equal(manifest.handler, 'api/index.js');
assert.deepEqual(Object.keys(manifest.environment || {}), [], 'Unexpected embedded function environment');
const routes = config.routes;
const filesystem = routes.findIndex(route => route.handle === 'filesystem');
assert.ok(filesystem >= 0, 'Missing static file routing');
for (const url of ['/plugins.html', '/plugin.html', '/api/config', '/api/payments/stripe/webhook', '/vault-test/api/me']) {
  const route = routes.slice(filesystem + 1).find(r => r.src && new RegExp(r.src).test(url));
  assert.equal(route?.dest, '/api/index', 'Unexpected destination for ' + url);
}
for (const rule of json(path.join(root, 'vercel.json')).headers) {
  for (const { key, value } of rule.headers) {
    assert.ok(routes.slice(0, filesystem).some(r => r.headers?.[key] === value &&
      new RegExp(r.src).test('/index.html')), 'Missing static response header ' + key);
  }
}

const published = path.join(output, 'static');
const assets = files(published);
assert.deepEqual(assets, files(path.join(root, 'public')), 'Unexpected or missing static files');
for (const name of assets) {
  assert.match(name, /\.(?:html|css|js|svg|png|webp|ico|woff2?)$/i);
  assert.ok(read(path.join(published, name)).equals(read(path.join(root, 'public', name))), 'Stale asset ' + name);
}
const functionFiles = files(path.join(output, 'functions'));
const prefix = 'api/index.func/';
assert.ok(functionFiles.every(file => file.startsWith(prefix)), 'Unexpected additional function');
const bundled = functionFiles.map(file => file.slice(prefix.length));
for (const module of ['sharp', '@libsql']) {
  assert.ok(bundled.some(name => name.startsWith('node_modules/') && name.includes(module)
    && name.includes('linux-x64') && name.endsWith('.node')), 'Missing Linux x64 binary for ' + module);
}
for (const name of ['api/index.js', 'server.js', 'private/dashboard.html', 'src/certs/supabase-prod-ca-2021.crt',
  'src/migrations.js', 'src/stripe.js', 'src/media.js', 'public/scripts.html', 'public/script.html', 'public/404.html']) {
  assert.ok(read(path.join(fn, name)).equals(read(path.join(root, name))), 'Stale function file ' + name);
}
for (const name of bundled) {
  assert.doesNotMatch(name, /^(?:data|storage|tools|\.git)\/|(?:^|\/)\.env(?:\.|$)|\.(?:sqlite3?|db|zip|jar)$/i);
}
const size = bundled.reduce((bytes, name) => bytes + fs.statSync(path.join(fn, name)).size, 0);
console.log(`PASS ${manifest.runtime}, ${assets.length} static assets, routing, headers and function contents (${size} bytes)`);
