const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword } = require('../server/password');

test('accepts the right password and rejects a wrong one', () => {
  const stored = hashPassword('secret-pass-1');
  assert.equal(verifyPassword('secret-pass-1', stored), true);
  assert.equal(verifyPassword('secret-pass-2', stored), false);
  assert.equal(verifyPassword('', stored), false);
});

test('never stores the plain password and salts every hash differently', () => {
  const a = hashPassword('same-password');
  const b = hashPassword('same-password');
  assert.ok(a.startsWith('scrypt$'));
  assert.ok(!a.includes('same-password'));
  assert.notEqual(a, b);
  assert.equal(verifyPassword('same-password', a), true);
  assert.equal(verifyPassword('same-password', b), true);
});

test('handles unicode passwords', () => {
  const stored = hashPassword('كلمة-سر-ß-🔑');
  assert.equal(verifyPassword('كلمة-سر-ß-🔑', stored), true);
  assert.equal(verifyPassword('كلمة-سر-ß', stored), false);
});

test('malformed stored hashes and odd inputs return false instead of throwing', () => {
  for (const bad of [undefined, null, '', 'plain', 'scrypt$', 'scrypt$zz$zz', 'md5$aa$bb']) {
    assert.equal(verifyPassword('x', bad), false);
  }
  const stored = hashPassword('abc12345');
  assert.equal(verifyPassword(undefined, stored), false);
  assert.equal(verifyPassword(null, stored), false);
});
