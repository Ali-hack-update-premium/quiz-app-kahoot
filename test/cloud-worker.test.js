// The real Worker bundle, running in workerd (Miniflare), talking to the fake Supabase.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { Miniflare } = require('miniflare');
const { build } = require('../cloud/build');
const fake = require('../support/fake-supabase');

let sb, mf, token;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (p, { method = 'GET', body, auth = true } = {}) => {
  const res = await mf.dispatchFetch(`http://worker${p}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: auth && token ? { Authorization: `Bearer ${token}` } : {} });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};
const rt = (action, body) => call(`/api/rt/play/${action}`, { method: 'POST', body, auth: false });
const poll = (code, tok, rev = '') => call(`/api/rt/play/poll?code=${code}&token=${tok}&rev=${rev}`, { auth: false });

before(async () => {
  sb = fake.create({ key: 'sb_secret_test' });
  const port = await sb.start();
  const out = path.join(os.tmpdir(), `quiz-worker-${process.pid}.js`);
  await build({ outfile: out, settings: { SUPABASE_URL: typeof port === 'string' ? port : `http://127.0.0.1:${port.port || port}`, SUPABASE_KEY: 'sb_secret_test', ADMIN_PASSWORD: 'pw', PAGES_URL: 'https://pages.test/quiz-app' } });
  mf = new Miniflare({ name: 'w', modules: true, script: require('fs').readFileSync(out, 'utf8'), compatibilityDate: '2024-09-01' });
  await mf.ready;
});
after(async () => {
  await mf.dispose();
  await sb.stop();
});

const quiz = {
  title: 'Cloud Quiz', language: 'en',
  questions: [
    { type: 'mcq', text: '<p>Capital of France?</p>', answers: [{ id: 'a', text: '<p>Paris</p>', correct: true }, { id: 'b', text: '<p>Rome</p>', correct: false }], timeLimitSec: 30, weight: 10 },
    { type: 'tf', text: '<p>The sky is blue.</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }], timeLimitSec: 30, weight: 10 },
  ],
};

test('admin routes need the password', async () => {
  assert.equal((await call('/api/admin/templates', { auth: false })).status, 401);
  assert.equal((await call('/api/admin/login', { method: 'POST', body: { password: 'nope' }, auth: false })).status, 401);
  const ok = await call('/api/admin/login', { method: 'POST', body: { password: 'pw' }, auth: false });
  assert.equal(ok.status, 200);
  token = ok.data.token;
  assert.equal((await call('/api/admin/me')).status, 200);
});

test('quiz templates: create, list, duplicate, rename, delete', async () => {
  assert.equal((await call('/api/admin/templates', { method: 'POST', body: quiz })).status, 201);
  assert.equal((await call('/api/admin/templates', { method: 'POST', body: quiz })).status, 409);
  const list = await call('/api/admin/templates');
  assert.equal(list.data.quizzes.length, 1);
  assert.equal(list.data.quizzes[0].questionCount, 2);
  const dup = await call('/api/admin/templates/Cloud%20Quiz/duplicate', { method: 'POST' });
  assert.equal(dup.data.title, 'Cloud Quiz (copy)');
  const renamed = await call('/api/admin/templates/Cloud%20Quiz%20(copy)', { method: 'PUT', body: { ...quiz, title: 'Other' } });
  assert.equal(renamed.data.title, 'Other');
  assert.equal((await call('/api/admin/templates/Other', { method: 'DELETE' })).status, 200);
  assert.equal((await call('/api/admin/templates/Other')).status, 404);
  assert.equal((await call('/api/admin/templates', { method: 'POST', body: { title: '' } })).status, 400);
});

test('a whole quiz with three players', async () => {
  const created = await call('/api/admin/sessions', { method: 'POST', body: { quiz: 'Cloud Quiz' } });
  assert.equal(created.status, 201);
  const code = created.data.code;
  assert.match(created.data.joinUrl, /^https:\/\/pages\.test\/quiz-app\/play\/\?s=/);
  assert.equal((await call(`/api/session/${code}`, { auth: false })).data.title, 'Cloud Quiz');
  assert.equal((await call('/api/session/ZZZZZZ', { auth: false })).status, 404);
  assert.match((await call(`/api/admin/sessions/${code}/qr.svg`)).data, /<svg/);

  const players = [];
  for (const name of ['Ann', 'Ben', 'Cy']) {
    const j = await rt('join', { code, name, avatar: {} });
    assert.equal(j.data.ok, true, JSON.stringify(j.data));
    players.push({ name, token: j.data.token });
  }
  assert.equal((await rt('join', { code, name: 'ann' })).data.error, 'name_taken');

  const first = await poll(code, players[0].token);
  assert.equal(first.data.changed, true);
  assert.equal(first.data.state.phase, 'lobby');
  assert.equal((await poll(code, players[0].token, first.data.rev)).data.changed, false);

  const started = await call(`/api/admin/sessions/${code}/start`, { method: 'POST' });
  assert.equal(started.data.phase, 'intro');
  const [pa, pb, pc] = players;
  assert.equal((await rt('answer', { code, token: pa.token, answerIds: ['a'] })).data.error, 'not_accepting'); // still in the 3 s intro
  await sleep(3300);
  const live = await poll(code, pa.token);
  assert.equal(live.data.state.phase, 'answering');

  assert.equal((await rt('answer', { code, token: pa.token, answerIds: ['a'] })).data.ok, true);
  assert.equal((await rt('answer', { code, token: pa.token, answerIds: ['b'] })).data.error, 'already_answered');
  assert.equal((await rt('answer', { code, token: pb.token, answerIds: ['a'] })).data.ok, true);
  assert.equal((await call(`/api/admin/sessions/${code}`)).data.phase, 'answering');
  assert.equal((await rt('answer', { code, token: pc.token, answerIds: ['b'] })).data.ok, true);
  assert.equal((await call(`/api/admin/sessions/${code}`)).data.phase, 'reveal'); // everybody answered: results right away

  const rev = await poll(code, pa.token, live.data.rev);
  assert.equal(rev.data.state.phase, 'reveal');
  assert.equal(rev.data.state.me.points > 0, true);
  const cState = (await poll(code, pc.token)).data.state;
  assert.equal(cState.me.points, 0);

  await call(`/api/admin/sessions/${code}/next`, { method: 'POST' });
  await sleep(3300);
  for (const p of [pa, pb, pc]) assert.equal((await rt('answer', { code, token: p.token, answerIds: ['true'] })).data.ok, true);
  const last = await call(`/api/admin/sessions/${code}/next`, { method: 'POST' });
  assert.equal(['finished', 'reveal'].includes(last.data.phase), true);
  if (last.data.phase !== 'finished') await call(`/api/admin/sessions/${code}/next`, { method: 'POST' });
  const done = await call(`/api/admin/sessions/${code}`);
  assert.equal(done.data.phase, 'finished');

  const report = await rt('report', { code, token: pa.token });
  assert.equal(report.data.ok, true);
  assert.equal(report.data.report.questions.length, 2);

  const fb = await call('/api/feedback', { method: 'POST', auth: false, body: { name: 'Ann', message: 'Great!', sessionName: done.data.sessionName } });
  assert.equal(fb.status, 201);
  assert.equal((await call('/api/admin/logs/feedback')).data.feedback[0].message, 'Great!');

  const hist = await call('/api/admin/sessions/history');
  assert.equal(hist.data.sessions.length, 1);
  assert.equal(hist.data.sessions[0].playerCount, 3);
  const saved = await call(`/api/admin/sessions/history/${encodeURIComponent(hist.data.sessions[0].sessionName)}`);
  assert.equal(saved.data.players.length, 3);

  const closed = await call(`/api/admin/sessions/${code}`, { method: 'DELETE' });
  assert.equal(closed.data.saved, true);
  assert.equal((await poll(code, pa.token)).data.closed, true);
});

test('pictures: type is checked by content, then served from storage', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  const upload = async (bytes, name) => {
    const boundary = '----t' + Date.now();
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const res = await mf.dispatchFetch('http://worker/api/admin/backgrounds', { method: 'POST', body, headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    return { status: res.status, data: await res.json() };
  };
  assert.equal((await upload(Buffer.from('<svg/>'.repeat(10)), 'x.png')).status, 400);
  const ok = await upload(png, 'a.png');
  assert.equal(ok.status, 201);
  const got = await mf.dispatchFetch(`http://worker/backgrounds/${ok.data.file}`);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('access-control-allow-origin'), '*');
});
