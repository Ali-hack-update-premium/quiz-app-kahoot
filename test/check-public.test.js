// The "why does my public address not work" report: each situation gives its own verdict.
require('../support/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { diagnose, gather, format } = require('../scripts/check-public');

const up = { ok: true, status: 200, body: 'ok' };
const dnsOk = { ok: true, addresses: ['104.16.1.1'] };
const dnsNo = { ok: false, error: 'ENOTFOUND' };
const facts = (over = {}) => ({
  address: 'https://a-b-c.trycloudflare.com', host: 'a-b-c.trycloudflare.com', localUrl: 'http://localhost:3000/healthz',
  local: up, systemDns: dnsOk, publicDns: { '1.1.1.1': dnsOk, '8.8.8.8': dnsOk }, remote: up, play: { ok: true, status: 200, body: '' }, ...over,
});
const problem = (f) => diagnose(f)[0].problem || '';

test('everything fine', () => {
  assert.equal(diagnose(facts())[0].problem, null);
});
test('the app is not running here', () => {
  assert.match(problem(facts({ local: { ok: false, error: 'ECONNREFUSED' } })), /app itself does not answer/);
});
test('no DNS anywhere: the address does not exist (old address or tunnel not running)', () => {
  assert.match(problem(facts({ systemDns: dnsNo, publicDns: { '1.1.1.1': dnsNo, '8.8.8.8': dnsNo }, remote: { ok: false, error: 'ENOTFOUND' } })), /does not exist on the internet/);
});
test('public DNS knows it but this computer does not: local DNS problem', () => {
  const v = diagnose(facts({ systemDns: dnsNo, remote: { ok: false, error: 'ENOTFOUND' } }))[0];
  assert.match(v.problem, /THIS computer/);
  assert.ok(v.fix.some((x) => /flushdns/.test(x)));
});
test('DNS fine but the connection fails: something blocks Cloudflare', () => {
  assert.match(problem(facts({ remote: { ok: false, error: 'UND_ERR_CONNECT_TIMEOUT' } })), /connecting to it fails/);
});
test('Cloudflare answers without a tunnel behind it (1033 / 530)', () => {
  assert.match(problem(facts({ remote: { ok: true, status: 530, body: 'error code: 1033' } })), /no tunnel is connected/);
});
test('tunnel connected but the app is down (502)', () => {
  assert.match(problem(facts({ remote: { ok: true, status: 502, body: 'Bad gateway' } })), /cannot reach the app/);
});
test('gather() and format() work with fake network parts and print a readable report', async () => {
  const f = await gather('https://a-b-c.trycloudflare.com/', 3000, {
    http: async () => up, systemDns: async () => dnsOk, publicDns: async () => ({ '1.1.1.1': dnsOk }),
  });
  assert.equal(f.address, 'https://a-b-c.trycloudflare.com');
  const text = format(f, diagnose(f));
  assert.match(text, /\[ OK \] App on this computer/);
  assert.match(text, /RESULT: The address works/);
});
