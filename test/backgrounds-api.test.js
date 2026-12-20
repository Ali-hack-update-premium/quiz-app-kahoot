require('../support/env');
const fs = require('fs');
const path = require('path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const files = require('../server/storage/files');
const bg = require('../server/quiz/backgrounds');
const client = require('../support/client');

let call;
before(async () => {
  await client.start();
  call = client.api(await client.login());
});
after(() => client.stop());
beforeEach(() => {
  for (const dir of [files.DIRS.templates, files.DIRS.backgrounds]) for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
});

// Minimal files that start like real images (the server only looks at the first bytes).
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(32, 3)]);

function form(buffer, name = 'pic.png', type = 'image/png', extra = {}) {
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type }), name);
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return fd;
}
const upload = (buffer, name, type) => call('POST', '/api/admin/backgrounds', form(buffer, name, type));
const onDisk = () => fs.readdirSync(files.DIRS.backgrounds).sort();
const quiz = (title, background) => ({
  title,
  background,
  questions: [{ type: 'mcq', text: '<p>Q</p>', answers: [{ id: 'a', text: '<p>A</p>', correct: true }, { id: 'b', text: '<p>B</p>', correct: false }] }],
});

test('detectType recognises JPG, PNG and WebP by their first bytes', () => {
  assert.equal(bg.detectType(PNG), 'png');
  assert.equal(bg.detectType(JPG), 'jpg');
  assert.equal(bg.detectType(WEBP), 'webp');
  for (const bad of [Buffer.from('GIF89a' + 'x'.repeat(20)), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), Buffer.from('hello world, not an image'), Buffer.alloc(5), Buffer.alloc(0), 'text', null]) {
    assert.equal(bg.detectType(bad), null);
  }
});

test('upload needs an admin session', async () => {
  const res = await client.api(null)('POST', '/api/admin/backgrounds', form(PNG));
  assert.equal(res.status, 401);
  assert.deepEqual(onDisk(), []);
});

test('PNG, JPG and WebP uploads are accepted and stored under random names', async () => {
  for (const [buf, ext] of [[PNG, 'png'], [JPG, 'jpg'], [WEBP, 'webp']]) {
    const res = await upload(buf, `anything.${ext}`, `image/${ext}`);
    assert.equal(res.status, 201);
    assert.match(res.body.file, new RegExp(`^[a-f0-9]{24}\\.${ext}$`));
    assert.equal(res.body.url, `/backgrounds/${res.body.file}`);
    assert.deepEqual(fs.readFileSync(path.join(files.DIRS.backgrounds, res.body.file)), buf);
  }
  assert.equal(onDisk().length, 3);
});

test('the extension comes from the file contents, not from the file name', async () => {
  const res = await upload(PNG, 'photo.jpg', 'image/jpeg');
  assert.match(res.body.file, /\.png$/);
});

test('the same image uploaded twice gets two different names', async () => {
  const a = await upload(PNG);
  const b = await upload(PNG);
  assert.notEqual(a.body.file, b.body.file);
});

test('uploaded images are served publicly with the right type', async () => {
  const { body } = await upload(PNG);
  for (const headers of [{}, { 'X-Forwarded-For': '203.0.113.9' }]) {
    const res = await fetch(`${client.url()}${body.url}`, { headers });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('files that are not JPG, PNG or WebP are refused, whatever they claim to be', async () => {
  const cases = [
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'), 'x.png', 'image/png'],
    ['text pretending to be PNG', Buffer.from('hello world, definitely a picture'), 'x.png', 'image/png'],
    ['GIF', Buffer.from('GIF89a' + 'x'.repeat(30)), 'x.gif', 'image/gif'],
    ['HTML', Buffer.from('<html><script>alert(1)</script></html>'), 'x.jpg', 'image/jpeg'],
    ['too short', Buffer.from([0xff, 0xd8, 0xff]), 'x.jpg', 'image/jpeg'],
    ['empty', Buffer.alloc(0), 'x.png', 'image/png'],
  ];
  for (const [label, buf, name, type] of cases) {
    const res = await upload(buf, name, type);
    assert.equal(res.status, 400, label);
  }
  assert.deepEqual(onDisk(), []);
});

test('uploads over 5 MB are refused with 413', async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024, 7)]);
  const res = await upload(big);
  assert.equal(res.status, 413);
  assert.match(res.body.error, /5 MB/);
  assert.deepEqual(onDisk(), []);
});

test('a request without a file, or with extra fields, is refused', async () => {
  assert.equal((await call('POST', '/api/admin/backgrounds', new FormData())).status, 400);
  assert.equal((await call('POST', '/api/admin/backgrounds', form(PNG, 'a.png', 'image/png', { note: 'x' }))).status, 400);
  assert.deepEqual(onDisk(), []);
});

test('a quiz can use an uploaded background, but not a file that does not exist', async () => {
  const { body } = await upload(PNG);
  const ok = await call('POST', '/api/admin/templates', quiz('With BG', body.file));
  assert.equal(ok.status, 201);
  assert.equal(ok.body.background, body.file);

  const missing = await call('POST', '/api/admin/templates', quiz('Missing BG', 'f'.repeat(24) + '.png'));
  assert.equal(missing.status, 400);
  assert.ok(missing.body.details.some((d) => d.field === 'background'));
  const traversal = await call('POST', '/api/admin/templates', quiz('Evil BG', '../../app.db'));
  assert.equal(traversal.status, 400);
});

test('the player view points at the uploaded background', async () => {
  const { body } = await upload(JPG);
  await call('POST', '/api/admin/templates', quiz('Pic', body.file));
  const view = await call('GET', '/api/admin/templates/Pic/player-view');
  assert.equal(view.body.background, `/backgrounds/${body.file}`);
});

test('switching to the default background deletes the old image', async () => {
  const { body } = await upload(PNG);
  await call('POST', '/api/admin/templates', quiz('Switch', body.file));
  assert.deepEqual(onDisk(), [body.file]);
  const saved = await call('PUT', '/api/admin/templates/Switch', quiz('Switch', null));
  assert.equal(saved.body.background, null);
  assert.deepEqual(onDisk(), []);
});

test('replacing the image deletes the old one', async () => {
  const a = (await upload(PNG)).body.file;
  const b = (await upload(JPG)).body.file;
  await call('POST', '/api/admin/templates', quiz('Replace', a));
  await call('PUT', '/api/admin/templates/Replace', quiz('Replace', b));
  assert.deepEqual(onDisk(), [b]);
});

test('an image shared by two quizzes is kept until both stop using it', async () => {
  const { body } = await upload(PNG);
  await call('POST', '/api/admin/templates', quiz('One', body.file));
  await call('POST', '/api/admin/templates', quiz('Two', body.file));
  await call('PUT', '/api/admin/templates/One', quiz('One', null));
  assert.deepEqual(onDisk(), [body.file]); // Two still uses it
  await call('DELETE', '/api/admin/templates/Two');
  assert.deepEqual(onDisk(), []);
});

test('duplicating a quiz shares the image, and deleting the original keeps it', async () => {
  const { body } = await upload(PNG);
  await call('POST', '/api/admin/templates', quiz('Orig', body.file));
  await call('POST', '/api/admin/templates/Orig/duplicate');
  await call('DELETE', '/api/admin/templates/Orig');
  assert.deepEqual(onDisk(), [body.file]);
});

test('pruneOrphans removes old unused images and keeps used and recent ones', async () => {
  const used = (await upload(PNG)).body.file;
  const oldUnused = (await upload(JPG)).body.file;
  const recentUnused = (await upload(WEBP)).body.file;
  await call('POST', '/api/admin/templates', quiz('Uses', used));
  const old = new Date(Date.now() - 48 * 3600 * 1000);
  fs.utimesSync(path.join(files.DIRS.backgrounds, oldUnused), old, old);
  fs.utimesSync(path.join(files.DIRS.backgrounds, used), old, old);

  assert.equal(bg.pruneOrphans(), 1);
  assert.deepEqual(onDisk(), [used, recentUnused].sort());
  assert.equal(bg.pruneOrphans(0), 1); // with no age limit the recent unused one goes too
  assert.deepEqual(onDisk(), [used]);
});

test('pruneOrphans leaves unrelated files alone', () => {
  fs.writeFileSync(path.join(files.DIRS.backgrounds, 'notes.txt'), 'keep me');
  assert.equal(bg.pruneOrphans(0), 0);
  assert.ok(fs.existsSync(path.join(files.DIRS.backgrounds, 'notes.txt')));
});

test('exists and remove only accept names created by the upload route', () => {
  assert.equal(bg.exists('../app.db'), false);
  assert.equal(bg.exists('a'.repeat(24) + '.png'), false);
  assert.doesNotThrow(() => bg.remove('../app.db'));
  assert.ok(fs.existsSync(path.join(files.DIRS.backgrounds, '..', 'app.db')));
});

// ---------- pictures in questions and answers

const withPictures = (title, questionImage, answerImage) => ({
  title,
  background: null,
  questions: [
    { type: 'text', text: '<p>What is this?</p>', accepted: ['A cat'], image: questionImage },
    { type: 'mcq', text: '<p>Which one?</p>', answers: [{ id: 'a', text: '', image: answerImage, correct: true }, { id: 'b', text: '<p>B</p>', correct: false }] },
  ],
});

test('pictures of questions and answers are kept while a quiz uses them, even when it has no background', async () => {
  const q = (await upload(PNG)).body.file;
  const a = (await upload(JPG)).body.file;
  assert.equal((await call('POST', '/api/admin/templates', withPictures('Pics', q, a))).status, 201);
  const old = Date.now() - 3 * 24 * 60 * 60 * 1000;
  for (const f of onDisk()) fs.utimesSync(path.join(files.DIRS.backgrounds, f), old / 1000, old / 1000);
  await upload(WEBP); // triggers the tidy-up of old unused pictures
  assert.ok(onDisk().includes(q), 'the question picture stays');
  assert.ok(onDisk().includes(a), 'the answer picture stays');
  const view = (await call('GET', '/api/admin/templates/Pics/player-view')).body;
  assert.equal(view.questions[0].image, `/backgrounds/${q}`);
  assert.equal(view.questions[1].answers[0].image, `/backgrounds/${a}`);
});

test('replacing or removing a picture deletes the old file unless another quiz still uses it', async () => {
  const q = (await upload(PNG)).body.file;
  const a = (await upload(JPG)).body.file;
  assert.equal((await call('POST', '/api/admin/templates', withPictures('One', q, a))).status, 201);
  assert.equal((await call('POST', '/api/admin/templates/One/duplicate')).status, 201);
  assert.equal((await call('PUT', '/api/admin/templates/One', withPictures('One', null, a))).status, 200);
  assert.ok(onDisk().includes(q), 'the copy still uses the question picture');
  assert.equal((await call('DELETE', '/api/admin/templates/One%20(copy)')).status, 200);
  assert.ok(!onDisk().includes(q), 'nobody uses it any more');
  assert.ok(onDisk().includes(a), 'quiz One still uses the answer picture');
  assert.equal((await call('DELETE', '/api/admin/templates/One')).status, 200);
  assert.deepEqual(onDisk(), []);
});

test('a quiz cannot use a picture that was never uploaded or a path outside the upload folder', async () => {
  const ghost = `${'0'.repeat(24)}.png`;
  const missing = await call('POST', '/api/admin/templates', withPictures('Ghost', ghost, null));
  assert.equal(missing.status, 400);
  assert.match(JSON.stringify(missing.body), /not found/);
  const evil = await call('POST', '/api/admin/templates', withPictures('Evil', '../templates/Evil.txt', null));
  assert.equal(evil.status, 400);
});
