const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLimiter } = require('../server/ratelimit');
const { isAllowedOrigin } = require('../server/game/origin');

test('limiter allows up to max hits per window per key', () => {
  let t = 0;
  const l = createLimiter({ max: 3, windowMs: 1000, now: () => t });
  assert.ok(l.hit('a').ok && l.hit('a').ok && l.hit('a').ok);
  const blocked = l.hit('a');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.retryAfterMs, 1000);
  assert.ok(l.hit('b').ok, 'other keys are not affected');
});
test('limiter starts a new window after the time passed', () => {
  let t = 0;
  const l = createLimiter({ max: 1, windowMs: 1000, now: () => t });
  assert.ok(l.hit('a').ok);
  assert.equal(l.hit('a').ok, false);
  t = 1000;
  assert.ok(l.hit('a').ok);
});
test('limiter forgets old keys so memory does not grow forever', () => {
  let t = 0;
  const l = createLimiter({ max: 1, windowMs: 1000, now: () => t });
  for (let i = 0; i < 50; i++) l.hit(`ip${i}`);
  assert.equal(l.size(), 50);
  t = 5000;
  l.hit('new');
  assert.equal(l.size(), 1);
});

const req = (headers) => ({ headers });
test('origin: no Origin header is allowed (not a browser)', () => {
  assert.equal(isAllowedOrigin(req({ host: 'localhost:3000' })), true);
});
test('origin: same host is allowed, other sites are not', () => {
  assert.equal(isAllowedOrigin(req({ host: 'localhost:3000', origin: 'http://localhost:3000' })), true);
  assert.equal(isAllowedOrigin(req({ host: 'localhost:3000', origin: 'https://evil.example' })), false);
  assert.equal(isAllowedOrigin(req({ host: 'localhost:3000', origin: 'http://localhost:4000' })), false);
});
test('origin: the public tunnel address is allowed', () => {
  const r = req({ host: 'localhost:3000', origin: 'https://quiz.trycloudflare.com' });
  assert.equal(isAllowedOrigin(r, ['https://quiz.trycloudflare.com']), true);
  assert.equal(isAllowedOrigin(r, ['https://other.trycloudflare.com']), false);
});
test('origin: garbage is refused', () => {
  assert.equal(isAllowedOrigin(req({ host: 'a', origin: 'not a url' })), false);
  assert.equal(isAllowedOrigin(req({ host: 'a', origin: 'null' })), false);
});
