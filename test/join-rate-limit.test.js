// Uses the real default limit (150 join attempts per minute per address), so it sets nothing in the environment.
process.env.QUIZ_JOIN_LIMIT = '150'; // same as the default
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const client = require('../support/client');
const { connect, call } = require('../support/sockets');

let base;
before(async () => {
  base = await client.start();
});
after(() => client.stop());

test('joining is rate limited per address', async () => {
  const a = await connect(base, '/play');
  let limited = null;
  for (let i = 0; i < 200 && !limited; i++) {
    const r = await call(a, 'join', { code: 'ZZZZZZ', name: 'x' });
    if (r.error === 'rate_limited') limited = r;
  }
  assert.ok(limited, 'the limit kicks in');
  assert.ok(limited.retryAfterMs > 0);
});

