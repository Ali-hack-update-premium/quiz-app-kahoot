require('../support/env');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const files = require('../server/storage/files');

test('sanitizeName strips characters that are unsafe in file names', () => {
  assert.equal(files.sanitizeName('My Quiz'), 'My Quiz');
  assert.equal(files.sanitizeName('  My: Quiz?/..\\x  '), 'My Quiz..x');
  assert.equal(files.sanitizeName('a<b>c|d*e"f'), 'abcdef');
  assert.equal(files.sanitizeName('too    many   spaces'), 'too many spaces');
});

test('sanitizeName keeps Arabic and German letters', () => {
  assert.equal(files.sanitizeName('اختبار الرياضيات'), 'اختبار الرياضيات');
  assert.equal(files.sanitizeName('Größe & Übung'), 'Größe & Übung');
});

test('sanitizeName removes leading dots and trailing dots or spaces', () => {
  assert.equal(files.sanitizeName('..hidden'), 'hidden');
  assert.equal(files.sanitizeName('name. . '), 'name');
});

test('sanitizeName rejects empty, dots-only and reserved names with status 400', () => {
  for (const bad of ['', '   ', '...', '../..', 'CON', 'nul', 'COM1', null, undefined]) {
    assert.throws(() => files.sanitizeName(bad), (err) => err.status === 400, `should reject ${JSON.stringify(bad)}`);
  }
});

test('sanitizeName limits the length', () => {
  const name = files.sanitizeName('a'.repeat(300));
  assert.equal(name.length, 100);
});

test('resolveIn stays inside the data folder', () => {
  const ok = files.resolveIn('templates', 'quiz.txt');
  assert.equal(path.dirname(ok), path.resolve(files.DIRS.templates));
  for (const bad of ['../app.db', '../../etc/passwd', 'sub/quiz.txt', '/etc/passwd']) {
    assert.throws(() => files.resolveIn('templates', bad), (err) => err.status === 400, bad);
  }
});

test('writeText and readText round-trip, including unicode', () => {
  files.writeText('templates', 'round.txt', '{"title":"اختبار ü"}');
  assert.equal(files.readText('templates', 'round.txt'), '{"title":"اختبار ü"}');
  assert.equal(files.exists('templates', 'round.txt'), true);
});

test('writeText replaces an existing file and leaves no temp file behind', () => {
  files.writeText('templates', 'replace.txt', 'one');
  files.writeText('templates', 'replace.txt', 'two');
  assert.equal(files.readText('templates', 'replace.txt'), 'two');
  assert.deepEqual(fs.readdirSync(files.DIRS.templates).filter((f) => f.endsWith('.tmp')), []);
});

test('list returns only matching files, newest first', () => {
  files.writeText('sessions', 'a.txt', 'x');
  files.writeText('sessions', 'ignore.json', 'x');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(files.DIRS.sessions, 'a.txt'), old, old);
  files.writeText('sessions', 'b.txt', 'xx');

  const listed = files.list('sessions');
  assert.deepEqual(listed.map((f) => f.name), ['b', 'a']);
  assert.equal(listed[0].fileName, 'b.txt');
  assert.equal(listed[0].size, 2);
});

test('remove deletes a file and ignores missing ones', () => {
  files.writeText('templates', 'gone.txt', 'x');
  files.remove('templates', 'gone.txt');
  assert.equal(files.exists('templates', 'gone.txt'), false);
  assert.doesNotThrow(() => files.remove('templates', 'gone.txt'));
  assert.throws(() => files.remove('templates', '../app.db'), (err) => err.status === 400);
});

test('reading a missing file throws', () => {
  assert.throws(() => files.readText('templates', 'does-not-exist.txt'));
});
