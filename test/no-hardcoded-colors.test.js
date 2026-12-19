// Branding lives in branding.json. Our own CSS and HTML must use theme variables, never fixed hex colors.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'vendor' || e.name === 'fonts') continue;
      walk(p, out);
    } else if (/\.(css|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('no hard-coded hex colors in public css/html', () => {
  const root = path.join(__dirname, '..', 'public');
  const offenders = [];
  for (const f of walk(root)) {
    const text = fs.readFileSync(f, 'utf8');
    const m = text.match(/#[0-9a-fA-F]{3,8}\b(?![\w-])/g);
    // allow url(#anchor) style fragments by ignoring matches that are not valid color lengths
    const hits = (m || []).filter((x) => [4, 5, 7, 9].includes(x.length));
    if (hits.length) offenders.push(`${path.relative(root, f)}: ${[...new Set(hits)].join(', ')}`);
  }
  assert.deepEqual(offenders, []);
});
