// The branding.json that ships with the app must be valid and point at files that exist.
require('../support/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const B = require('../server/branding');

const root = path.join(__dirname, '..');
const shipped = JSON.parse(fs.readFileSync(path.join(root, 'branding.json'), 'utf8'));

test('shipped branding.json has no warnings', () => {
  assert.deepEqual(B.normalizeBranding(shipped).warnings, []);
});

test('shipped branding points at files that exist', () => {
  for (const key of ['logo', 'favicon', 'defaultBackground']) {
    assert.ok(shipped[key], `${key} is set`);
    assert.ok(fs.existsSync(path.join(root, 'public', shipped[key])), `${shipped[key]} exists`);
  }
});

test('shipped branding is navy and gold, light theme', () => {
  assert.equal(shipped.theme, 'light');
  assert.match(shipped.appName, /Korani/);
  assert.ok(shipped.colors.light.gold && shipped.colors.dark.gold);
});
