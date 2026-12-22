require('../support/env');
const net = require('net');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extractTunnelUrl, quickReady, waitUntilReachable, startTunnel, startPublic } = require('../scripts/start-public');

const FAKE = path.join(__dirname, '..', 'support', 'fake-cloudflared.js');
const APP = path.join(__dirname, '..', 'server', 'index.js');

const fakeTunnel = (mode, extra = {}) => ({
  command: process.execPath,
  args: [FAKE, 'tunnel'],
  env: { FAKE_MODE: mode },
  ready: quickReady,
  timeoutMs: 5000,
  ...extra,
});

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function waitFor(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* keep trying */
    }
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('extractTunnelUrl finds the address in cloudflared output', () => {
  const box = 'INF |  Your quick Tunnel has been created! Visit it at:  |\nINF |  https://Some-Words-123.trycloudflare.com  |';
  assert.equal(extractTunnelUrl(box), 'https://some-words-123.trycloudflare.com');
});

test('extractTunnelUrl ignores other addresses and empty input', () => {
  assert.equal(extractTunnelUrl('see https://developers.cloudflare.com/docs'), null);
  assert.equal(extractTunnelUrl('http://abc.trycloudflare.com'), null); // must be https
  assert.equal(extractTunnelUrl(''), null);
  assert.equal(extractTunnelUrl(undefined), null);
});

test('quick mode: reads the tunnel address, starts the app with it and stops both on request', async () => {
  const port = await freePort();
  const run = await startPublic({
    tunnel: fakeTunnel('quick'),
    app: { command: process.execPath, args: [APP], env: { PORT: String(port) } },
    forwardOutput: false,
  });
  try {
    assert.equal(run.url, 'https://fake-test-tunnel.trycloudflare.com');
    await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/admin/login.html`)).status === 200);
    assert.match(run.getAppOutput(), /Public:\s+https:\/\/fake-test-tunnel\.trycloudflare\.com/);
  } finally {
    run.stop();
  }
  await run.exited;
  assert.notEqual(run.tunnelProcess.exitCode ?? run.tunnelProcess.signalCode, null);
  assert.notEqual(run.appProcess.exitCode ?? run.appProcess.signalCode, null);
});

test('named mode: uses the configured address once the tunnel has connected', async () => {
  const run = await startPublic({
    tunnel: fakeTunnel('named', { ready: (out) => (/registered tunnel connection/i.test(out) ? 'https://quiz.example.com' : null) }),
    app: { command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], env: {} },
    forwardOutput: false,
  });
  try {
    assert.equal(run.url, 'https://quiz.example.com');
  } finally {
    run.stop();
  }
  await run.exited;
});

test('reports a helpful message when cloudflared is not installed', async () => {
  await assert.rejects(
    startTunnel({ command: 'definitely-not-installed-cloudflared', args: [], ready: extractTunnelUrl, timeoutMs: 5000 }),
    (err) => /Could not find/.test(err.message) && /Install cloudflared/.test(err.message) && /cloudflare\.com/.test(err.message)
  );
});

test('fails with the tunnel output when the tunnel stops before it is ready', async () => {
  await assert.rejects(startTunnel(fakeTunnel('die')), (err) => /The tunnel stopped/.test(err.message) && /simulated failure/.test(err.message));
});

test('fails with a timeout message when the tunnel never reports an address', async () => {
  await assert.rejects(startTunnel(fakeTunnel('silent', { timeoutMs: 300 })), /did not report a public address/);
});

test('the app is not started when the tunnel fails', async () => {
  const port = await freePort();
  await assert.rejects(
    startPublic({
      tunnel: fakeTunnel('die'),
      app: { command: process.execPath, args: [APP], env: { PORT: String(port) } },
      forwardOutput: false,
    })
  );
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`)); // nothing is listening
});

test('if the app stops, the tunnel is shut down too', async () => {
  const run = await startPublic({
    tunnel: fakeTunnel('quick'),
    app: { command: process.execPath, args: ['-e', 'process.exit(3)'], env: {} },
    forwardOutput: false,
  });
  const code = await run.exited;
  assert.equal(code, 3);
  assert.notEqual(run.tunnelProcess.exitCode ?? run.tunnelProcess.signalCode, null);
});

// The cause of DNS_PROBE_FINISHED_NXDOMAIN: the address is printed before it exists on the internet.
const BOX = 'INF |  https://Some-Words-123.trycloudflare.com  |';

test('quick mode is not ready when the address is printed, only once the connection is registered', () => {
  assert.equal(quickReady(BOX), null);
  assert.equal(quickReady('INF Registered tunnel connection connIndex=0'), null, 'no address yet');
  assert.equal(quickReady(`${BOX}\nINF Registered tunnel connection connIndex=0 location=fra01`), 'https://some-words-123.trycloudflare.com');
  assert.equal(quickReady(''), null);
});

test('quick mode waits for the registration before the app is started', async () => {
  const t0 = Date.now();
  const { child, url } = await startTunnel(fakeTunnel('quick'));
  child.kill();
  assert.equal(url, 'https://fake-test-tunnel.trycloudflare.com');
  assert.ok(Date.now() - t0 >= 350, 'did not return at the first line');
});

const reply = (status, body) => async () => ({ status, text: async () => body });

test('waitUntilReachable: keeps trying while the address does not exist yet, then succeeds', async () => {
  let calls = 0;
  const fetchFn = async () => {
    if (++calls < 4) throw new Error('getaddrinfo ENOTFOUND');
    return { status: 200, text: async () => 'ok\n' };
  };
  const r = await waitUntilReachable('https://a.trycloudflare.com', { fetchFn, wait: async () => {}, timeoutMs: 60000 });
  assert.deepEqual(r, { status: 'ok' });
  assert.equal(calls, 4);
});

test('waitUntilReachable: an error page from the edge is not "ready"', async () => {
  const r = await waitUntilReachable('https://a.trycloudflare.com', { fetchFn: reply(502, 'Bad gateway'), publicDns: async () => false, wait: async () => {}, timeoutMs: 0 });
  assert.deepEqual(r, { status: 'not-published' });
});

test('waitUntilReachable: tells apart "not published" from "only this computer cannot see it yet"', async () => {
  const fail = async () => { throw new Error('ENOTFOUND'); };
  const base = { fetchFn: fail, wait: async () => {}, timeoutMs: 0 };
  assert.deepEqual(await waitUntilReachable('https://a.trycloudflare.com', { ...base, publicDns: async (h) => h === 'a.trycloudflare.com' }), { status: 'local-dns' });
  assert.deepEqual(await waitUntilReachable('https://a.trycloudflare.com', { ...base, publicDns: async () => false }), { status: 'not-published' });
});
