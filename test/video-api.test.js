// Question videos: upload checks, saving with a quiz, clean-up, and what players get.
require('../support/env');
const fs = require('fs');
const path = require('path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const files = require('../server/storage/files');
const bg = require('../server/quiz/backgrounds');
const client = require('../support/client');
const { validateTemplate } = require('../server/quiz/validate');
const { toPlayerQuiz } = require('../server/quiz/playerView');

let call, base;
before(async () => {
  base = await client.start();
  call = client.api(await client.login());
});
after(() => client.stop());
beforeEach(() => {
  for (const dir of [files.DIRS.templates, files.DIRS.backgrounds]) for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
});

// Files that start like real videos (the server only looks at the first bytes).
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(32, 1)]);
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(32, 1)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40, 2)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

const form = (buffer, name = 'v.mp4', type = 'video/mp4') => {
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type }), name);
  return fd;
};
const uploadVideo = (buffer, name, type) => call('POST', '/api/admin/videos', form(buffer, name, type));
const onDisk = () => fs.readdirSync(files.DIRS.backgrounds).sort();
const quiz = (title, video) => ({
  title,
  questions: [{ type: 'mcq', text: '<p>Q</p>', ...(video ? { video } : {}), answers: [{ id: 'a', text: '<p>A</p>', correct: true }, { id: 'b', text: '<p>B</p>', correct: false }] }],
});

test('detectVideoType: MP4 and WebM yes; QuickTime, images, text no', () => {
  assert.equal(bg.detectVideoType(MP4), 'mp4');
  assert.equal(bg.detectVideoType(WEBM), 'webm');
  for (const bad of [MOV, PNG, Buffer.from('hello world, not a video at all'), Buffer.alloc(5), null]) assert.equal(bg.detectVideoType(bad), null);
});

test('upload needs an admin session and a real video', async () => {
  assert.equal((await client.api(null)('POST', '/api/admin/videos', form(MP4))).status, 401);
  assert.equal((await uploadVideo(PNG, 'v.mp4', 'video/mp4')).status, 400);
  assert.equal((await uploadVideo(MOV, 'v.mov', 'video/quicktime')).status, 400);
  assert.deepEqual(onDisk(), []);
  const ok = await uploadVideo(MP4);
  assert.equal(ok.status, 201);
  assert.match(ok.body.file, /^[a-f0-9]{24}\.mp4$/);
  assert.equal((await uploadVideo(WEBM, 'v.webm', 'video/webm')).body.file.endsWith('.webm'), true);
});

test('the image upload still refuses videos, and a video cannot be used as a picture or background', async () => {
  const fd = new FormData();
  fd.append('file', new Blob([MP4], { type: 'image/png' }), 'x.png');
  assert.equal((await call('POST', '/api/admin/backgrounds', fd)).status, 400);
  const { body } = await uploadVideo(MP4);
  const asImage = validateTemplate({ title: 'T', background: body.file, questions: [] });
  assert.ok(asImage.errors.some((e) => e.field === 'background'));
  const q = { type: 'mcq', text: '<p>Q</p>', image: body.file, answers: [{ text: 'A', correct: true }, { text: 'B' }] };
  assert.ok(validateTemplate({ title: 'T', questions: [q] }).errors.some((e) => /picture/.test(e.message)));
});

test('a quiz keeps its video; a made-up or missing file is refused', async () => {
  const { body } = await uploadVideo(MP4);
  const saved = await call('POST', '/api/admin/templates', quiz('With Video', body.file));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.questions[0].video, body.file);
  assert.equal('video' in (await call('POST', '/api/admin/templates', quiz('No Video'))).body.questions[0], false);
  const missing = await call('POST', '/api/admin/templates', quiz('Missing', 'a'.repeat(24) + '.mp4'));
  assert.equal(missing.status, 400);
  assert.equal((await call('POST', '/api/admin/templates', quiz('Bad', '../x.mp4'))).status, 400);
});

test('the video file is served with a video type and byte ranges, and removed with the quiz', async () => {
  const { body } = await uploadVideo(MP4);
  await call('POST', '/api/admin/templates', quiz('Served', body.file));
  const res = await fetch(`${base}/backgrounds/${body.file}`, { headers: { Range: 'bytes=0-9' } });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.equal((await call('DELETE', '/api/admin/templates/Served')).status, 200);
  assert.deepEqual(onDisk(), [], 'unused video is deleted with the quiz');
});

test('removing the video from a quiz deletes the file unless another quiz uses it; orphans are pruned', async () => {
  const { body } = await uploadVideo(MP4);
  await call('POST', '/api/admin/templates', quiz('A', body.file));
  await call('POST', '/api/admin/templates', quiz('B', body.file));
  assert.equal((await call('PUT', '/api/admin/templates/A', quiz('A'))).status, 200);
  assert.deepEqual(onDisk(), [body.file], 'B still uses it');
  assert.equal((await call('PUT', '/api/admin/templates/B', quiz('B'))).status, 200);
  assert.deepEqual(onDisk(), []);
  const orphan = (await uploadVideo(WEBM, 'o.webm', 'video/webm')).body.file;
  await new Promise((r) => setTimeout(r, 20)); // the file's time stamp must be in the past
  assert.equal(bg.pruneOrphans(0), 1);
  assert.equal(onDisk().includes(orphan), false);
});

test('players get the video address; questions without video get null', () => {
  const file = 'a'.repeat(24) + '.mp4';
  const t = validateTemplate({ title: 'T', questions: [{ type: 'mcq', text: '<p>Q</p>', video: file, answers: [{ text: 'A', correct: true }, { text: 'B' }] }, { type: 'info', text: '<p>I</p>' }] }).template;
  const view = toPlayerQuiz(t, {});
  assert.equal(view.questions[0].video, `/backgrounds/${file}`);
  assert.equal(view.questions[1].video, null);
});

test('the finished player report marks questions that had a video', () => {
  const { Session } = require('../server/game/session');
  const { createFakeClock } = require('../support/fake-clock');
  const file = 'b'.repeat(24) + '.webm';
  const mk = (extra) => ({ type: 'mcq', text: '<p>Q</p>', ...extra, answers: [{ text: 'A', correct: true }, { text: 'B' }] });
  const { template } = validateTemplate({ title: 'T', questions: [mk({ video: file }), mk({})] });
  const clock = createFakeClock();
  const s = new Session({ code: 'ABC234', sessionName: 'T_x', template, clock, introMs: 10 });
  const p = s.join({ name: 'Ann' });
  s.start();
  for (let k = 0; k < 2; k++) {
    clock.advance(11);
    s.answer(p.id, [s.questions[k].answers[0].id]);
    s.next();
  }
  assert.equal(s.phase, 'finished');
  assert.deepEqual(s.playerReport(p.id).questions.map((q) => q.hasVideo), [true, false]);
});
