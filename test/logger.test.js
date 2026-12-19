require('../support/env');
const { test, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../server/storage/db');
const { logError, expressErrorHandler, safeSocketHandler } = require('../server/logger');

beforeEach(() => {
  store.db.exec('DELETE FROM error_log');
  mock.method(console, 'error', () => {}); // keep test output clean
});

function fakeRes() {
  return {
    headersSent: false,
    statusCode: null,
    body: null,
    status(s) { this.statusCode = s; return this; },
    json(b) { this.body = b; return this; },
  };
}

test('logError saves message, source, stack and details', () => {
  logError(new Error('boom'), 'unit', { a: 1 });
  const [row] = store.listErrors();
  assert.equal(row.message, 'boom');
  assert.equal(row.source, 'unit');
  assert.match(row.stack, /boom/);
  assert.deepEqual(JSON.parse(row.details), { a: 1 });
});

test('logError accepts strings and plain objects, not only Error instances', () => {
  logError('just a string', 'unit');
  logError({ code: 42 }, 'unit');
  const messages = store.listErrors().map((r) => r.message);
  assert.ok(messages.includes('just a string'));
  assert.ok(messages.includes('{"code":42}'));
});

test('logError accepts string details and details that cannot be serialised', () => {
  logError(new Error('a'), 'unit', 'plain details');
  const circular = {};
  circular.self = circular;
  assert.doesNotThrow(() => logError(new Error('b'), 'unit', circular));
  assert.equal(store.listErrors().length, 2);
});

test('logError never throws even when the database write fails', () => {
  store.db.exec('ALTER TABLE error_log RENAME TO error_log_hidden');
  try {
    assert.doesNotThrow(() => logError(new Error('db is down'), 'unit'));
  } finally {
    store.db.exec('ALTER TABLE error_log_hidden RENAME TO error_log');
  }
});

test('express handler logs 500 errors and hides the message from the client', () => {
  const res = fakeRes();
  expressErrorHandler(new Error('secret internals'), { method: 'GET', originalUrl: '/x' }, res, () => {});
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'Internal server error' });
  const [row] = store.listErrors();
  assert.equal(row.message, 'secret internals');
  assert.equal(row.source, 'http');
  assert.deepEqual(JSON.parse(row.details), { method: 'GET', url: '/x' });
});

test('express handler returns 4xx messages to the client without logging them', () => {
  const res = fakeRes();
  const err = Object.assign(new Error('Invalid name'), { status: 400 });
  expressErrorHandler(err, { method: 'POST', originalUrl: '/y' }, res, () => {});
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { error: 'Invalid name' });
  assert.equal(store.listErrors().length, 0);
});

test('express handler passes validation details and codes to the client for 4xx errors only', () => {
  const details = [{ field: 'title', message: 'Enter a quiz title.' }];
  const res = fakeRes();
  expressErrorHandler(Object.assign(new Error('Problems'), { status: 400, details, code: 'invalid' }), { method: 'POST', originalUrl: '/q' }, res, () => {});
  assert.deepEqual(res.body, { error: 'Problems', details, code: 'invalid' });

  const res500 = fakeRes();
  expressErrorHandler(Object.assign(new Error('Boom'), { status: 500, details, code: 'internal' }), { method: 'GET', originalUrl: '/q' }, res500, () => {});
  assert.deepEqual(res500.body, { error: 'Internal server error' });
});

test('express handler passes the error on when the response was already started', () => {
  const res = fakeRes();
  res.headersSent = true;
  let passed = null;
  const err = new Error('late');
  expressErrorHandler(err, { method: 'GET', originalUrl: '/z' }, res, (e) => { passed = e; });
  assert.equal(passed, err);
  assert.equal(res.statusCode, null);
});

test('safeSocketHandler runs the handler normally when nothing fails', async () => {
  let got = null;
  const wrapped = safeSocketHandler('answer', async (payload) => { got = payload; });
  await wrapped({ choice: 2 });
  assert.deepEqual(got, { choice: 2 });
  assert.equal(store.listErrors().length, 0);
});

test('safeSocketHandler logs a failure and answers the ack callback', async () => {
  const wrapped = safeSocketHandler('answer', async () => { throw new Error('handler crashed'); });
  let ackValue = null;
  await wrapped({ choice: 1 }, (v) => { ackValue = v; });
  assert.deepEqual(ackValue, { ok: false, error: 'Internal server error' });
  const [row] = store.listErrors();
  assert.equal(row.message, 'handler crashed');
  assert.equal(row.source, 'socket:answer');
});

test('safeSocketHandler also catches synchronous throws and works without an ack', async () => {
  const wrapped = safeSocketHandler('join', () => { throw new Error('sync fail'); });
  await assert.doesNotReject(() => wrapped({ name: 'x' }));
  assert.equal(store.listErrors()[0].source, 'socket:join');
});
