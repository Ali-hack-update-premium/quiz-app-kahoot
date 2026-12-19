require('../support/env');
const fs = require('fs');
const path = require('path');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const files = require('../server/storage/files');
const store = require('../server/quiz/store');
const { assertValidTemplate } = require('../server/quiz/validate');

const make = (title, over = {}) =>
  assertValidTemplate({
    title,
    language: 'en',
    questions: [{ type: 'mcq', text: '<p>Q</p>', answers: [{ id: 'a', text: '<p>A</p>', correct: true }, { id: 'b', text: '<p>B</p>', correct: false }] }],
    ...over,
  });

beforeEach(() => {
  for (const f of fs.readdirSync(files.DIRS.templates)) fs.unlinkSync(path.join(files.DIRS.templates, f));
});

test('create saves <Title>.txt containing the quiz as JSON', () => {
  const saved = store.create(make('Geography'));
  assert.ok(fs.existsSync(path.join(files.DIRS.templates, 'Geography.txt')));
  const onDisk = JSON.parse(fs.readFileSync(path.join(files.DIRS.templates, 'Geography.txt'), 'utf8'));
  assert.equal(onDisk.title, 'Geography');
  assert.equal(onDisk.questions.length, 1);
  assert.ok(saved.createdAt && saved.updatedAt);
});

test('Arabic and German titles become file names as they are', () => {
  store.create(make('اختبار الجغرافيا'));
  store.create(make('Größe & Übung'));
  assert.deepEqual(fs.readdirSync(files.DIRS.templates).sort(), ['Größe & Übung.txt', 'اختبار الجغرافيا.txt'].sort());
  assert.equal(store.get('اختبار الجغرافيا').title, 'اختبار الجغرافيا');
});

test('creating a quiz with an existing title fails with 409, ignoring capital letters', () => {
  store.create(make('Geography'));
  for (const title of ['Geography', 'geography', 'GEOGRAPHY']) {
    assert.throws(() => store.create(make(title)), (e) => e.status === 409 && e.code === 'exists');
  }
  assert.equal(store.list().length, 1);
});

test('get finds a quiz regardless of capital letters and 404s when missing', () => {
  store.create(make('Geography'));
  assert.equal(store.get('geography').title, 'Geography');
  assert.throws(() => store.get('Nope'), (e) => e.status === 404);
  assert.throws(() => store.get('../app.db'), (e) => e.status === 400 || e.status === 404);
});

test('list returns a summary of every quiz, newest first', () => {
  store.create(make('Old', { language: 'de' }));
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(files.DIRS.templates, 'Old.txt'), old, old);
  store.create(make('New', { language: 'ar' }));
  const items = store.list();
  assert.deepEqual(items.map((i) => i.name), ['New', 'Old']);
  assert.equal(items[0].language, 'ar');
  assert.equal(items[0].questionCount, 1);
  assert.equal(items[0].fileName, 'New.txt');
});

test('save overwrites the quiz, keeps createdAt and updates updatedAt', async () => {
  const created = store.create(make('Geography'));
  await new Promise((r) => setTimeout(r, 5));
  const saved = store.save('Geography', make('Geography', { language: 'de' }));
  assert.equal(saved.language, 'de');
  assert.equal(saved.createdAt, created.createdAt);
  assert.notEqual(saved.updatedAt, created.updatedAt);
  assert.equal(store.get('Geography').language, 'de');
  assert.equal(store.list().length, 1);
});

test('changing the title renames the file and removes the old one', () => {
  store.create(make('Old Name'));
  store.save('Old Name', make('New Name'));
  assert.deepEqual(fs.readdirSync(files.DIRS.templates), ['New Name.txt']);
  assert.equal(store.get('New Name').title, 'New Name');
});

test('renaming to a title that already exists fails and changes nothing', () => {
  store.create(make('A'));
  store.create(make('B'));
  assert.throws(() => store.save('A', make('b')), (e) => e.status === 409);
  assert.deepEqual(store.list().map((i) => i.name).sort(), ['A', 'B']);
});

test('only changing capital letters in the title works', () => {
  store.create(make('geography'));
  store.save('geography', make('Geography'));
  assert.deepEqual(fs.readdirSync(files.DIRS.templates), ['Geography.txt']);
});

test('saving a quiz that does not exist fails with 404', () => {
  assert.throws(() => store.save('Missing', make('Missing')), (e) => e.status === 404);
});

test('remove deletes the file and returns the quiz', () => {
  store.create(make('Gone', { background: 'c'.repeat(24) + '.png' }));
  const removed = store.remove('Gone');
  assert.equal(removed.background, 'c'.repeat(24) + '.png');
  assert.equal(store.list().length, 0);
  assert.throws(() => store.remove('Gone'), (e) => e.status === 404);
});

test('duplicate makes "(copy)", then "(copy 2)" and so on', () => {
  store.create(make('Quiz'));
  assert.equal(store.duplicate('Quiz').title, 'Quiz (copy)');
  assert.equal(store.duplicate('Quiz').title, 'Quiz (copy 2)');
  assert.equal(store.duplicate('Quiz (copy)').title, 'Quiz (copy) (copy)');
  assert.equal(store.list().length, 4);
  assert.equal(store.get('Quiz (copy)').questions.length, 1);
});

test('duplicating a quiz with a very long title still works', () => {
  const long = 'x'.repeat(100);
  store.create(make(long));
  const copy = store.duplicate(long);
  assert.ok(copy.title.length <= 100);
  assert.match(copy.title, /\(copy\)$/);
});

test('a damaged file shows up in the list as damaged and cannot be opened, but can be deleted', () => {
  files.writeText('templates', 'Broken.txt', '{ not json');
  store.create(make('Fine'));
  const items = store.list();
  assert.equal(items.find((i) => i.name === 'Broken').error, 'damaged');
  assert.equal(items.find((i) => i.name === 'Fine').error, undefined);
  assert.throws(() => store.get('Broken'), (e) => e.status === 422);
  assert.equal(store.remove('Broken'), null);
});

test('saving over a damaged file replaces it', () => {
  files.writeText('templates', 'Broken.txt', '{ not json');
  store.save('Broken', make('Broken'));
  assert.equal(store.get('Broken').questions.length, 1);
});

test('backgroundsInUse collects the images quizzes still use', () => {
  const a = 'a'.repeat(24) + '.png';
  const b = 'b'.repeat(24) + '.jpg';
  store.create(make('One', { background: a }));
  store.create(make('Two', { background: a }));
  store.create(make('Three', { background: b }));
  store.create(make('Four'));
  assert.deepEqual([...store.backgroundsInUse()].sort(), [a, b]);
});

test('files other than .txt in the folder are ignored', () => {
  fs.writeFileSync(path.join(files.DIRS.templates, 'notes.md'), 'x');
  store.create(make('Real'));
  assert.deepEqual(store.list().map((i) => i.name), ['Real']);
});
