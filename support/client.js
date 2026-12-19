// Test helper for integration tests: starts the real server on a free port and logs in as admin.
// Require ../support/env BEFORE this file.
const { TEST_PASSWORD } = require('./env');
const { server, io, manager } = require('../server');

let base = null;

async function start() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return base;
}

function stop() {
  for (const s of manager.list()) manager.close(s.code); // no timers may keep the test process alive
  io.close();
  server.closeAllConnections?.();
}

async function login() {
  const res = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: TEST_PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`test login failed: ${res.status}`);
  return res.headers.getSetCookie().find((c) => c.startsWith('admin_session=')).split(';')[0];
}

// api(cookie)(method, path, body, extraHeaders) -> { status, headers, body (parsed JSON or text) }
function api(cookie) {
  return async (method, path, body, headers = {}) => {
    const init = { method, headers: { Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers } };
    if (body !== undefined) {
      if (body instanceof FormData) init.body = body;
      else {
        init.body = typeof body === 'string' ? body : JSON.stringify(body);
        init.headers['Content-Type'] = 'application/json';
      }
    }
    const res = await fetch(`${base}${path}`, init);
    const text = await res.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, headers: res.headers, body: parsed };
  };
}

module.exports = { start, stop, login, api, url: () => base, manager };
