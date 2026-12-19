require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const client = require('../support/client');
const db = require('../server/storage/db');

let admin, anon;
let sessionName;
before(async () => {
  await client.start();
  admin = client.api(await client.login());
  anon = client.api(null);
  await admin('POST', '/api/admin/templates', {
    title: 'Feedback Quiz',
    language: 'en',
    background: null,
    questions: [{ type: 'mcq', text: '<p>Q</p>', answers: [{ id: 'a', text: 'A', correct: true }, { id: 'b', text: 'B', correct: false }], timeLimitSec: 10, weight: 10 }],
  });
  sessionName = (await admin('POST', '/api/admin/sessions', { quiz: 'Feedback Quiz' })).body.sessionName;
});
after(() => client.stop());

test('feedback is stored with the player name and the session name', async () => {
  const res = await anon('POST', '/api/feedback', { sessionName, name: '  Anna  ', message: ' Great quiz! ' });
  assert.equal(res.status, 201);
  const row = db.listFeedback(10).find((r) => r.session_name === sessionName);
  assert.equal(row.player_name, 'Anna');
  assert.equal(row.message, 'Great quiz!');
  assert.ok(row.created_at);
});
test('feedback works for a session that was saved and closed earlier', async () => {
  const s = (await admin('POST', '/api/admin/sessions', { quiz: 'Feedback Quiz' })).body;
  const session = client.manager.get(s.code);
  session.join({ name: 'Ben' });
  session.start();
  await admin('DELETE', `/api/admin/sessions/${s.code}`);
  assert.equal(client.manager.get(s.code), null);
  assert.equal((await anon('POST', '/api/feedback', { sessionName: s.sessionName, name: 'Ben', message: 'Thanks' })).status, 201);
});
test('feedback needs a name, a message of up to 1000 characters and a real session', async () => {
  const ok = { sessionName, name: 'Anna', message: 'hi' };
  assert.equal((await anon('POST', '/api/feedback', { ...ok, name: '' })).body.code, 'invalid_name');
  assert.equal((await anon('POST', '/api/feedback', { ...ok, name: 'x'.repeat(21) })).body.code, 'invalid_name');
  assert.equal((await anon('POST', '/api/feedback', { ...ok, message: '   ' })).body.code, 'invalid_message');
  assert.equal((await anon('POST', '/api/feedback', { ...ok, message: 'x'.repeat(1001) })).body.code, 'invalid_message');
  assert.equal((await anon('POST', '/api/feedback', { ...ok, message: 'x'.repeat(1000) })).status, 201);
  assert.equal((await anon('POST', '/api/feedback', { ...ok, sessionName: 'Made up_2020-01-01_00-00-00' })).body.code, 'no_session');
  assert.equal((await anon('POST', '/api/feedback', { ...ok, sessionName: '../app.db' })).status, 404);
  for (const junk of [null, 'text', 5, [], { name: { a: 1 }, message: [], sessionName: {} }]) {
    const r = await anon('POST', '/api/feedback', junk);
    assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(junk));
  }
});
test('feedback text is stored as plain text and is not changed into markup', async () => {
  await anon('POST', '/api/feedback', { sessionName, name: 'Eve', message: '<img src=x onerror=alert(1)>' });
  assert.equal(db.listFeedback(50).find((r) => r.player_name === 'Eve').message, '<img src=x onerror=alert(1)>'); // escaping is done when it is displayed
});
test('feedback is rate limited per address', async () => {
  let limited = false;
  for (let i = 0; i < 30 && !limited; i++) {
    const r = await anon('POST', '/api/feedback', { sessionName, name: 'Spam', message: 'x' });
    limited = r.status === 429;
  }
  assert.ok(limited);
});
