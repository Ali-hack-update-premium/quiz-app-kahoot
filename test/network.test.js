const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('../server/network');
const { normalizeConfig, normalizePublicBaseUrl } = require('../server/config');

// A minimal stand-in for an incoming request.
function req(remote, headers = {}) {
  return { socket: { remoteAddress: remote }, headers };
}

test('isPrivateIp recognises home, office and loopback addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.0.10', '169.254.1.1', '::1', 'fd12:3456::1', 'fe80::1', '::ffff:192.168.1.5']) {
    assert.equal(net.isPrivateIp(ip), true, ip);
  }
});

test('isPrivateIp rejects public and malformed addresses', () => {
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '203.0.113.9', '2606:4700::1', '', undefined, 'not-an-ip', '300.1.1.1', '1.2.3']) {
    assert.equal(net.isPrivateIp(ip), false, String(ip));
  }
});

test('isLoopback only matches this computer', () => {
  assert.equal(net.isLoopback('127.0.0.1'), true);
  assert.equal(net.isLoopback('::1'), true);
  assert.equal(net.isLoopback('::ffff:127.0.0.1'), true);
  assert.equal(net.isLoopback('192.168.1.5'), false);
});

test('clientIp uses the socket address for direct connections', () => {
  assert.equal(net.clientIp(req('192.168.1.20')), '192.168.1.20');
  assert.equal(net.clientIp(req('::ffff:192.168.1.20')), '192.168.1.20');
});

test('clientIp ignores X-Forwarded-For from anything that is not this computer', () => {
  assert.equal(net.clientIp(req('203.0.113.9', { 'x-forwarded-for': '192.168.1.5' })), '203.0.113.9');
  assert.equal(net.clientIp(req('192.168.1.20', { 'x-forwarded-for': '8.8.8.8' })), '192.168.1.20');
});

test('clientIp reads the visitor from a tunnel running on this computer', () => {
  assert.equal(net.clientIp(req('127.0.0.1', { 'x-forwarded-for': '203.0.113.9' })), '203.0.113.9');
  assert.equal(net.clientIp(req('::1', { 'x-forwarded-for': '203.0.113.9' })), '203.0.113.9');
});

test('clientIp cannot be fooled by a visitor adding their own X-Forwarded-For', () => {
  // The tunnel appends the real visitor on the right, after whatever the visitor sent.
  assert.equal(net.clientIp(req('127.0.0.1', { 'x-forwarded-for': '192.168.1.5, 203.0.113.9' })), '203.0.113.9');
});

test('clientIp falls back to loopback when a local request has no forwarding header', () => {
  assert.equal(net.clientIp(req('127.0.0.1')), '127.0.0.1');
});

test('isLocalRequest allows this computer and the local network', () => {
  assert.equal(net.isLocalRequest(req('127.0.0.1')), true);
  assert.equal(net.isLocalRequest(req('::1')), true);
  assert.equal(net.isLocalRequest(req('192.168.1.20')), true);
  assert.equal(net.isLocalRequest(req('127.0.0.1', { 'x-forwarded-for': '192.168.1.50' })), true);
});

test('isLocalRequest blocks internet visitors, with or without a tunnel', () => {
  assert.equal(net.isLocalRequest(req('203.0.113.9')), false);
  assert.equal(net.isLocalRequest(req('127.0.0.1', { 'x-forwarded-for': '203.0.113.9' })), false);
  assert.equal(net.isLocalRequest(req('127.0.0.1', { 'x-forwarded-for': '192.168.1.5, 203.0.113.9' })), false);
});

test('isLocalRequest fails closed when a tunnel hides the visitor address', () => {
  for (const header of ['cf-ray', 'cf-connecting-ip', 'x-real-ip', 'x-forwarded-proto', 'forwarded', 'x-forwarded-host']) {
    assert.equal(net.isLocalRequest(req('127.0.0.1', { [header]: 'abc' })), false, header);
  }
});

test('localOnly answers 404 to remote visitors and passes local ones through', () => {
  const res = () => ({
    code: null,
    status(c) { this.code = c; return this; },
    type() { return this; },
    send() { return this; },
  });
  let called = 0;
  const gate = net.localOnly(true);

  const blocked = res();
  gate(req('203.0.113.9'), blocked, () => called++);
  assert.equal(blocked.code, 404);
  assert.equal(called, 0);

  const allowed = res();
  gate(req('192.168.1.20'), allowed, () => called++);
  assert.equal(allowed.code, null);
  assert.equal(called, 1);
});

test('localOnly(false) lets everyone through', () => {
  let called = 0;
  net.localOnly(false)(req('203.0.113.9'), {}, () => called++);
  assert.equal(called, 1);
});

test('buildPublicBaseUrl prefers the tunnel address, otherwise the LAN address', () => {
  assert.equal(net.buildPublicBaseUrl({ publicBaseUrl: 'https://quiz.example.com', port: 3000 }, '192.168.1.5'), 'https://quiz.example.com');
  assert.equal(net.buildPublicBaseUrl({ publicBaseUrl: null, port: 3000 }, '192.168.1.5'), 'http://192.168.1.5:3000');
});

test('lanAddress honours the publicHost override', () => {
  assert.equal(net.lanAddress({ publicHost: '10.0.0.7' }), '10.0.0.7');
  assert.equal(typeof net.lanAddress({}), 'string');
});

test('normalizePublicBaseUrl cleans up tunnel addresses', () => {
  assert.equal(normalizePublicBaseUrl('https://abc.trycloudflare.com/'), 'https://abc.trycloudflare.com');
  assert.equal(normalizePublicBaseUrl('  https://quiz.example.com/some/path?x=1 '), 'https://quiz.example.com');
  assert.equal(normalizePublicBaseUrl('http://localhost:3000'), 'http://localhost:3000');
});

test('normalizePublicBaseUrl treats empty values as "no tunnel"', () => {
  for (const v of [undefined, null, '', '   ']) assert.equal(normalizePublicBaseUrl(v), null);
});

test('normalizePublicBaseUrl rejects invalid addresses', () => {
  assert.throws(() => normalizePublicBaseUrl('quiz.example.com'), /not a valid URL/);
  assert.throws(() => normalizePublicBaseUrl('ftp://quiz.example.com'), /http/);
});

const base = { adminPasswordHash: 'h', cookieSecret: 's' };

test('normalizeConfig applies safe defaults', () => {
  const c = normalizeConfig(base, {});
  assert.equal(c.port, 3000);
  assert.equal(c.publicBaseUrl, null);
  assert.equal(c.adminLocalOnly, true);
  assert.equal(c.sessionHours, 8);
});

test('PUBLIC_BASE_URL overrides config.json, and PORT overrides the port', () => {
  const c = normalizeConfig({ ...base, publicBaseUrl: 'https://old.example.com', port: 4000 }, { PUBLIC_BASE_URL: 'https://new.trycloudflare.com/', PORT: '5000' });
  assert.equal(c.publicBaseUrl, 'https://new.trycloudflare.com');
  assert.equal(c.port, 5000);
});

test('adminLocalOnly stays on unless it is explicitly set to false', () => {
  assert.equal(normalizeConfig({ ...base, adminLocalOnly: false }, {}).adminLocalOnly, false);
  assert.equal(normalizeConfig({ ...base, adminLocalOnly: 0 }, {}).adminLocalOnly, true);
  assert.equal(normalizeConfig({ ...base, adminLocalOnly: null }, {}).adminLocalOnly, true);
});

test('normalizeConfig rejects an incomplete config', () => {
  assert.throws(() => normalizeConfig({}, {}), /incomplete/);
  assert.throws(() => normalizeConfig({ adminPasswordHash: 'h' }, {}), /incomplete/);
});

test('tunnelName defaults to none and is kept when set', () => {
  assert.equal(normalizeConfig(base, {}).tunnelName, null);
  assert.equal(normalizeConfig({ ...base, tunnelName: 'quiz' }, {}).tunnelName, 'quiz');
});
