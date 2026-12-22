// Simulates a tunnel: requests come from this computer (127.0.0.1) and carry the visitor in X-Forwarded-For.
const { TEST_PASSWORD } = require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { server, io } = require('../server');

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  io.close();
  server.closeAllConnections?.();
});

const INTERNET = { 'X-Forwarded-For': '203.0.113.9' };
const LAN = { 'X-Forwarded-For': '192.168.1.50' };

function get(path, headers = {}) {
  return fetch(`${base}${path}`, { headers: { Accept: 'application/json', ...headers }, redirect: 'manual' });
}

function login(password, headers = {}) {
  return fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: JSON.stringify({ password }),
  });
}

test('the admin login page is reachable locally and from the local network', async () => {
  assert.equal((await get('/admin/login.html')).status, 200);
  assert.equal((await get('/admin/login.html', LAN)).status, 200);
});

test('the admin pages and API look like they do not exist to internet visitors', async () => {
  for (const path of ['/admin/', '/admin/login.html', '/preview/', '/api/admin/me']) {
    const res = await get(path, INTERNET);
    assert.equal(res.status, 404, path);
  }
  assert.equal((await login(TEST_PASSWORD, INTERNET)).status, 404); // even the right password gets nowhere
});

test('a visitor cannot pretend to be local by adding their own X-Forwarded-For', async () => {
  const res = await get('/admin/login.html', { 'X-Forwarded-For': '192.168.1.5, 203.0.113.9' });
  assert.equal(res.status, 404);
});

test('a tunnel that hides the visitor address is treated as the internet', async () => {
  assert.equal((await get('/admin/login.html', { 'CF-Ray': 'abc123' })).status, 404);
});

test('the health check used by npm run public is open to internet visitors', async () => {
  const res = await fetch(`${base}/healthz`, { headers: INTERNET });
  assert.equal(res.status, 200);
  assert.equal((await res.text()).trim(), 'ok');
});

test('public endpoints stay open to internet visitors', async () => {
  const res = await fetch(`${base}/api/client-error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...INTERNET },
    body: '{}',
  });
  assert.equal(res.status, 200);
});

test('the admin cookie is only marked Secure when the connection used HTTPS', async () => {
  const plain = await login(TEST_PASSWORD, LAN);
  assert.equal(plain.status, 200);
  assert.doesNotMatch(plain.headers.getSetCookie().join(';'), /Secure/i);

  const https = await login(TEST_PASSWORD, { ...LAN, 'X-Forwarded-Proto': 'https' });
  assert.equal(https.status, 200);
  assert.match(https.headers.getSetCookie().join(';'), /Secure/i);
});

test('the login lockout is tracked per visitor, not per tunnel', async () => {
  const visitorA = { 'X-Forwarded-For': '192.168.1.10' };
  const visitorB = { 'X-Forwarded-For': '192.168.1.11' };
  for (let i = 0; i < 5; i++) assert.equal((await login('bad', visitorA)).status, 401);
  assert.equal((await login(TEST_PASSWORD, visitorA)).status, 429); // A is locked out
  assert.equal((await login(TEST_PASSWORD, visitorB)).status, 200); // B is not
});
