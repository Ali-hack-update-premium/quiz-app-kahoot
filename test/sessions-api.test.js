require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const client = require('../support/client');

let call, anon, base;
const quiz = {
  title: 'Api Quiz',
  language: 'en',
  background: null,
  questions: [
    { type: 'mcq', text: '<p>Q1</p>', answers: [{ id: 'a', text: 'A', correct: true }, { id: 'b', text: 'B', correct: false }], timeLimitSec: 10, weight: 10 },
  ],
};

before(async () => {
  base = await client.start();
  call = client.api(await client.login());
  anon = client.api(null);
  client.manager.introMs = 20;
  const res = await call('POST', '/api/admin/templates', quiz);
  assert.equal(res.status, 201);
});
after(() => client.stop());

test('the admin session API needs the admin login', async () => {
  for (const [method, path] of [['GET', '/api/admin/sessions'], ['POST', '/api/admin/sessions'], ['GET', '/api/admin/sessions/history'], ['GET', '/api/admin/sessions/ABC234/qr.svg'], ['POST', '/api/admin/sessions/ABC234/start'], ['DELETE', '/api/admin/sessions/ABC234']]) {
    const res = await anon(method, path, method === 'POST' ? {} : undefined);
    assert.equal(res.status, 401, `${method} ${path}`);
  }
});

test('opening a session needs a quiz that exists', async () => {
  assert.equal((await call('POST', '/api/admin/sessions', {})).status, 400);
  assert.equal((await call('POST', '/api/admin/sessions', { quiz: 5 })).status, 400);
  assert.equal((await call('POST', '/api/admin/sessions', { quiz: 'Nothing' })).status, 404);
});

test('a session opens in the lobby with a join link', async () => {
  const res = await call('POST', '/api/admin/sessions', { quiz: 'Api Quiz' });
  assert.equal(res.status, 201);
  assert.equal(res.body.phase, 'lobby');
  assert.match(res.body.code, /^[A-Z2-9]{6}$/);
  assert.ok(res.body.joinUrl.endsWith(`/play/?s=${res.body.code}`));
  assert.equal(res.body.canStart, false);
  const list = await call('GET', '/api/admin/sessions');
  assert.ok(list.body.sessions.some((s) => s.code === res.body.code));
  await call('DELETE', `/api/admin/sessions/${res.body.code}`);
});

test('the QR code is an SVG of the join link', async () => {
  const s = (await call('POST', '/api/admin/sessions', { quiz: 'Api Quiz' })).body;
  const res = await call('GET', `/api/admin/sessions/${s.code}/qr.svg`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /image\/svg\+xml/);
  assert.match(res.body, /^<\?xml|^<svg/);
  assert.equal((await call('GET', '/api/admin/sessions/NOPE12/qr.svg')).status, 404);
  await call('DELETE', `/api/admin/sessions/${s.code}`);
});

test('the join link and QR code use the public address when there is one', async () => {
  const express = require('express');
  const http = require('http');
  const QRCode = require('qrcode');
  const { createSessionsRouter } = require('../server/routes/sessions');
  const app = express();
  app.use('/s', createSessionsRouter({ manager: client.manager, getPublicBaseUrl: () => 'https://quiz.example.com' }));
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const root = `http://127.0.0.1:${srv.address().port}/s`;
    const created = await (await fetch(root, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quiz: 'Api Quiz' }) })).json();
    assert.equal(created.joinUrl, `https://quiz.example.com/play/?s=${created.code}`);
    const svg = await (await fetch(`${root}/${created.code}/qr.svg`)).text();
    const expected = await QRCode.toString(created.joinUrl, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    assert.equal(svg, expected);
    client.manager.close(created.code);
  } finally {
    srv.close();
  }
});

test('controls move the quiz forward and errors carry a code', async () => {
  const s = (await call('POST', '/api/admin/sessions', { quiz: 'Api Quiz' })).body;
  const path = (a) => `/api/admin/sessions/${s.code}/${a}`;
  const early = await call('POST', path('start'));
  assert.equal(early.status, 400);
  assert.equal(early.body.code, 'no_players');
  assert.equal((await call('POST', path('next'))).body.code, 'bad_state');
  const session = client.manager.get(s.code);
  session.join({ name: 'Anna' });
  const started = await call('POST', path('start'));
  assert.equal(started.status, 200);
  assert.equal(started.body.phase, 'intro');
  assert.equal((await call('POST', path('start'))).body.code, 'bad_state');
  assert.equal((await call('POST', path('previous'))).body.code, 'at_first');
  const next = await call('POST', path('next'));
  assert.equal(next.body.phase, 'answering');
  assert.equal((await call('POST', path('end'))).body.phase, 'finished');
  assert.equal((await call('GET', `/api/admin/sessions/${s.code}`)).body.resultSaved, true);
  const closed = await call('DELETE', `/api/admin/sessions/${s.code}`);
  assert.equal(closed.body.saved, true);
  assert.equal((await call('GET', `/api/admin/sessions/${s.code}`)).status, 404);
});

test('saved sessions can be listed and opened', async () => {
  const list = await call('GET', '/api/admin/sessions/history');
  assert.equal(list.status, 200);
  const entry = list.body.sessions.find((x) => x.quizTitle === 'Api Quiz');
  assert.ok(entry);
  const detail = await call('GET', `/api/admin/sessions/history/${encodeURIComponent(entry.sessionName)}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.quizTitle, 'Api Quiz');
  assert.equal((await call('GET', '/api/admin/sessions/history/nothing')).status, 404);
  assert.equal((await call('GET', '/api/admin/sessions/history/..%2Fapp.db')).status, 404);
});

test('players can look up a session without logging in, and only learn what the join page needs', async () => {
  const s = (await call('POST', '/api/admin/sessions', { quiz: 'Api Quiz' })).body;
  const res = await anon('GET', `/api/session/${s.code.toLowerCase()}`);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body).sort(), ['background', 'code', 'dir', 'joinable', 'language', 'phase', 'title']);
  assert.equal(res.body.joinable, true);
  assert.equal((await anon('GET', '/api/session/ZZZZZZ')).status, 404);
  await call('DELETE', `/api/admin/sessions/${s.code}`);
});
