const { TEST_PASSWORD } = require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../server/storage/db');
const { server, io } = require('../server');
const { isAdminCookieHeader } = require('../server/auth');

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  io.close();
  server.closeAllConnections?.();
});

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

function login(password) {
  return fetch(`${base}/api/admin/login`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ password }) });
}

function cookieFrom(res) {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith('admin_session='));
  return raw ? raw.split(';')[0] : null;
}

async function loginOk() {
  const res = await login(TEST_PASSWORD);
  assert.equal(res.status, 200);
  return cookieFrom(res);
}

test('the login page is public', async () => {
  const res = await fetch(`${base}/admin/login.html`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Admin Login/);
});

test('admin pages redirect a visitor without a session to the login page', async () => {
  const res = await fetch(`${base}/admin/`, { redirect: 'manual', headers: { Accept: 'text/html' } });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /\/admin\/login\.html$/);
});

test('admin API answers 401 to a visitor without a session', async () => {
  const res = await fetch(`${base}/api/admin/me`, { headers: { Accept: 'application/json' } });
  assert.equal(res.status, 401);
});

test('a wrong password is rejected and sets no cookie', async () => {
  const res = await login('wrong-password');
  assert.equal(res.status, 401);
  assert.equal(cookieFrom(res), null);
  assert.deepEqual(await res.json(), { error: 'Wrong password' });
});

test('a missing password is rejected', async () => {
  const res = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: JSON_HEADERS, body: '{}' });
  assert.equal(res.status, 401);
});

test('the right password sets a signed, HttpOnly, SameSite=Strict cookie', async () => {
  const res = await login(TEST_PASSWORD);
  assert.equal(res.status, 200);
  const header = res.headers.getSetCookie().find((c) => c.startsWith('admin_session='));
  assert.match(header, /HttpOnly/i);
  assert.match(header, /SameSite=Strict/i);
  assert.match(header, /^admin_session=s%3A/); // "s:" prefix means cookie-parser signed it
});

test('a valid session reaches the admin page and the admin API', async () => {
  const cookie = await loginOk();
  const page = await fetch(`${base}/admin/`, { headers: { Cookie: cookie, Accept: 'text/html' } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Quiz Admin/);
  const me = await fetch(`${base}/api/admin/me`, { headers: { Cookie: cookie, Accept: 'application/json' } });
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { admin: true });
});

test('a forged or tampered session cookie is rejected', async () => {
  const cookie = await loginOk();
  const tampered = cookie.slice(0, -3) + 'abc';
  for (const c of [tampered, 'admin_session=forged-token', 'admin_session=s%3Aabc.def']) {
    const res = await fetch(`${base}/api/admin/me`, { headers: { Cookie: c, Accept: 'application/json' } });
    assert.equal(res.status, 401, c);
  }
});

test('logging out invalidates the session on the server', async () => {
  const cookie = await loginOk();
  const out = await fetch(`${base}/api/admin/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(out.status, 200);
  const res = await fetch(`${base}/api/admin/me`, { headers: { Cookie: cookie, Accept: 'application/json' } });
  assert.equal(res.status, 401); // the old cookie no longer works, even though the browser still holds it
});

test('the preview page is admin-only', async () => {
  const res = await fetch(`${base}/preview/`, { headers: { Accept: 'application/json' } });
  assert.equal(res.status, 401);
});

test('socket cookie check accepts a valid session and rejects everything else', async () => {
  const cookie = await loginOk();
  assert.equal(isAdminCookieHeader(cookie), true);
  assert.equal(isAdminCookieHeader(`theme=dark; ${cookie}`), true);
  assert.equal(isAdminCookieHeader(''), false);
  assert.equal(isAdminCookieHeader(undefined), false);
  assert.equal(isAdminCookieHeader('admin_session=nonsense'), false);
  assert.equal(isAdminCookieHeader('other=1'), false);
});

test('browser error reports are written to the error log', async () => {
  store.db.exec('DELETE FROM error_log');
  const res = await fetch(`${base}/api/client-error`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ message: 'client boom', stack: 'at app.js:1', details: { page: '/play' } }),
  });
  assert.equal(res.status, 200);
  const [row] = store.listErrors();
  assert.equal(row.message, 'client boom');
  assert.equal(row.source, 'client');
  assert.match(row.stack, /app\.js/);
});

test('empty browser error reports are ignored', async () => {
  store.db.exec('DELETE FROM error_log');
  await fetch(`${base}/api/client-error`, { method: 'POST', headers: JSON_HEADERS, body: '{}' });
  assert.equal(store.listErrors().length, 0);
});

// Keep this test last: it locks the test client's address out.
test('five wrong passwords lock the client out, even for the right password', async () => {
  await loginOk(); // a successful login clears earlier failures
  for (let i = 0; i < 5; i++) assert.equal((await login('bad')).status, 401);
  const locked = await login(TEST_PASSWORD);
  assert.equal(locked.status, 429);
  assert.match((await locked.json()).error, /Too many attempts/);
});
