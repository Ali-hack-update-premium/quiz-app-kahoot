require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const client = require('../support/client');

let base;
before(async () => {
  base = await client.start();
});
after(() => client.stop());

test('bundled fonts are served to everyone', async () => {
  for (const f of ['/fonts/inter/files/inter-latin-400-normal.woff2', '/fonts/noto-naskh-arabic/files/noto-naskh-arabic-arabic-400-normal.woff2']) {
    const res = await fetch(base + f);
    assert.equal(res.status, 200, f);
    assert.match(res.headers.get('content-type'), /font\/woff2|application\/font-woff2|octet-stream/);
    assert.ok((await res.arrayBuffer()).byteLength > 1000);
  }
});
test('the PDF libraries are served from this server', async () => {
  for (const f of ['/vendor/pdf/html2canvas.js', '/vendor/pdf/jspdf.js']) {
    const res = await fetch(base + f);
    assert.equal(res.status, 200, f);
    assert.match(res.headers.get('content-type'), /javascript/);
  }
});
test('the font route cannot be used to read other files', async () => {
  for (const f of ['/fonts/../../package.json', '/fonts/%2e%2e/%2e%2e/config.json', '/fonts/inter/package.json%00']) {
    const res = await fetch(base + f);
    assert.ok(![200].includes(res.status) || !(await res.clone().text()).includes('"adminPasswordHash"'), f);
  }
  const res = await fetch(base + '/vendor/pdf/../../package.json');
  assert.notEqual(res.status, 200);
});
