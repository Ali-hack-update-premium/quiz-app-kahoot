// The designer's "Speed counts" field saves with the quiz, loads again, and the player lobby mentions it.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { TEST_PASSWORD } = require('../support/env');
const client = require('../support/client');
const browserHelper = require('../support/browser');

const skip = browserHelper.findChrome() ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
let base, browser, admin, page;

before(async () => {
  if (skip) return;
  base = await client.start();
  admin = client.api(await client.login());
  browser = await browserHelper.launch();
  page = await browser.newPage();
  await page.goto(`${base}/admin/login.html`);
  await page.type('#password', TEST_PASSWORD);
  await Promise.all([page.waitForNavigation(), page.click('#submit')]);
});
after(async () => {
  if (browser) await browser.close();
  if (!skip) client.stop();
});

test('speed share is saved from the designer, reloaded, and shown to players', { skip }, async () => {
  await page.goto(`${base}/admin/designer.html`);
  await page.waitForSelector('.q-body .ql-editor');
  assert.match(await page.$eval('#time-weight-note', (n) => n.textContent), /Off/);
  await page.type('#title', 'Speedy');
  await (await page.$('.q-card.open .q-body .ql-editor')).type('Capital of Germany?');
  await page.$eval('.q-card.open select[aria-label="Question type"]', (sel) => { sel.value = 'text'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForSelector('.q-card.open .list-editor input');
  await page.type('.q-card.open .list-editor input', 'Berlin');
  await page.$eval('#time-weight', (i) => { i.value = '30'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.match(await page.$eval('#time-weight-note', (n) => n.textContent), /30 %.*keeps 70 %/);
  await page.click('#save');
  await page.waitForFunction(() => /Saved at/.test(document.querySelector('#status').textContent), { timeout: 8000 });
  const saved = (await admin('GET', '/api/admin/templates/Speedy')).body;
  assert.equal(saved.timeWeight, 30);

  await page.goto(`${base}/admin/designer.html?name=Speedy`);
  await page.waitForFunction(() => document.querySelector('#title').value === 'Speedy');
  assert.equal(await page.$eval('#time-weight', (i) => i.value), '30');

  const { code } = (await admin('POST', '/api/admin/sessions', { quiz: 'Speedy' })).body;
  const phone = await browser.newPage();
  await phone.goto(`${base}/play/?s=${code}`);
  await phone.waitForSelector('form.join-card input');
  await phone.type('form.join-card input', 'Anna');
  await phone.click('form.join-card button[type=submit]');
  await phone.waitForSelector('#lobby-count');
  assert.match(await phone.$eval('body', (b) => b.innerText), /Faster answers earn more points/);
});
