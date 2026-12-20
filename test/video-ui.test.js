// A question with a video in real browsers: the designer uploads it, the phone and the big screen play it,
// and it keeps playing (same element) when the screens redraw for the next phase.
require('../support/env');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { TEST_PASSWORD } = require('../support/env');
const client = require('../support/client');
const browserHelper = require('../support/browser');

function haveFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const skip = !browserHelper.findChrome() ? 'Chrome not found (set CHROME_PATH to run browser tests)' : !haveFfmpeg() ? 'ffmpeg not found (needed to make a test video)' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let base, browser, admin, page, videoPath;
before(async () => {
  if (skip) return;
  videoPath = path.join(os.tmpdir(), `quiz-test-video-${process.pid}.webm`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=15:duration=20', '-c:v', 'libvpx', '-b:v', '100k', videoPath]);
  base = await client.start();
  admin = client.api(await client.login());
  client.manager.introMs = 1500;
  browser = await browserHelper.launch();
  page = await browser.newPage();
  await page.goto(`${base}/admin/login.html`);
  await page.type('#password', TEST_PASSWORD);
  await Promise.all([page.waitForNavigation(), page.click('#submit')]);
});
after(async () => {
  if (browser) await browser.close();
  if (!skip) client.stop();
  if (videoPath) fs.rmSync(videoPath, { force: true });
});

test('video question: upload in the designer, play on the phone and the big screen without restarting', { skip }, async () => {
  await page.goto(`${base}/admin/designer.html`);
  await page.waitForSelector('.q-body .ql-editor');
  await page.type('#title', 'Video Quiz');
  await (await page.$('.q-card.open .q-body .ql-editor')).type('What do you see?');
  await page.$eval('.q-card.open select[aria-label="Question type"]', (sel) => { sel.value = 'text'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForSelector('.q-card.open .list-editor input');
  await page.type('.q-card.open .list-editor input', 'Test pattern');
  const input = await page.$('.q-card.open .video-field input[type=file]');
  await input.uploadFile(videoPath);
  await page.waitForSelector('.q-card.open .video-thumb');
  await page.click('#save');
  await page.waitForFunction(() => /Saved at/.test(document.querySelector('#status').textContent), { timeout: 8000 });
  const saved = (await admin('GET', '/api/admin/templates/Video%20Quiz')).body;
  assert.match(saved.questions[0].video, /^[a-f0-9]{24}\.webm$/);

  const { code } = (await admin('POST', '/api/admin/sessions', { quiz: 'Video Quiz' })).body;
  const ctx = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser);
  const phone = await ctx.newPage();
  await phone.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
  await phone.goto(`${base}/play/?s=${code}`);
  await phone.waitForSelector('form.join-card input');
  await phone.type('form.join-card input', 'Anna');
  await phone.click('form.join-card button[type=submit]');
  await phone.waitForSelector('#lobby-count');
  const adminPage = await browser.newPage();
  await adminPage.goto(`${base}/admin/session.html?code=${code}`);
  await adminPage.waitForSelector('.qr');

  await phone.bringToFront();
  await admin('POST', `/api/admin/sessions/${code}/start`);
  await phone.waitForSelector('.qv video.qv-video');
  await phone.$eval('video', (v) => { window.__video = v; });
  await phone.waitForFunction(() => window.__video.currentTime > 0.3, { timeout: 8000 }); // it plays during the intro
  await phone.waitForSelector('.qv[data-phase="answering"] .qv-input');
  const after = await phone.evaluate(() => ({ same: document.querySelector('video') === window.__video, paused: window.__video.paused, t: window.__video.currentTime }));
  assert.equal(after.same, true, 'the same video element survives the redraw');
  assert.equal(after.paused, false);
  assert.ok(after.t > 0.5, `kept its place (${after.t})`);

  await adminPage.bringToFront();
  await adminPage.waitForSelector('.qv video.qv-video');
  assert.equal(await adminPage.$eval('video', (v) => v.src.includes('/backgrounds/')), true);

  // the answer comes in, the reveal redraws the screen: still the same video
  await phone.bringToFront();
  await phone.type('.qv-input', 'Test pattern');
  await phone.click('.qv-submit');
  await phone.waitForSelector('.qv[data-phase="reveal"]');
  await sleep(300);
  assert.equal(await phone.evaluate(() => document.querySelector('video') === window.__video && !window.__video.paused), true, 'still playing at the reveal');
});
