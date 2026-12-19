const { test } = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('../public/shared/i18n.js');

test('supports English, German and Arabic', () => {
  assert.deepEqual(I18n.LANGUAGES.sort(), ['ar', 'de', 'en']);
});

test('every language has exactly the same keys as English', () => {
  const english = Object.keys(I18n.STRINGS.en).sort();
  for (const lang of ['de', 'ar']) {
    assert.deepEqual(Object.keys(I18n.STRINGS[lang]).sort(), english, `${lang} must have the same keys as en`);
  }
});

const SAME_IN_GERMAN = new Set(['feedback', 'reportQuiz']); // used as an English loanword in German

test('no translation is empty or just a copy of the English text (except placeholders)', () => {
  for (const lang of ['de', 'ar']) {
    for (const [key, value] of Object.entries(I18n.STRINGS[lang])) {
      assert.ok(typeof value === 'string' && value.trim() !== '', `${lang}.${key} is empty`);
      if (lang === 'de' && SAME_IN_GERMAN.has(key)) continue;
      if (!/^\{n\}/.test(I18n.STRINGS.en[key]) && !/\{n\}[a-z ]*$/.test(I18n.STRINGS.en[key])) {
        assert.notEqual(value, I18n.STRINGS.en[key], `${lang}.${key} is still English`);
      }
    }
  }
});

test('placeholders are the same in every language', () => {
  const names = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
  for (const key of Object.keys(I18n.STRINGS.en)) {
    for (const lang of ['de', 'ar']) assert.equal(names(I18n.STRINGS[lang][key]), names(I18n.STRINGS.en[key]), `${lang}.${key}`);
  }
});

test('Arabic text really is Arabic and German keeps its special letters', () => {
  assert.match(I18n.STRINGS.ar.true, /[\u0600-\u06FF]/);
  assert.match(I18n.STRINGS.ar.next, /[\u0600-\u06FF]/);
  assert.equal(I18n.STRINGS.de.previous, 'Zurück');
});

test('t fills in values', () => {
  assert.equal(I18n.t('en', 'questionOf', { n: 2, total: 5 }), 'Question 2 of 5');
  assert.equal(I18n.t('de', 'questionOf', { n: 2, total: 5 }), 'Frage 2 von 5');
  assert.equal(I18n.t('ar', 'questionOf', { n: 2, total: 5 }), 'السؤال 2 من 5');
  assert.equal(I18n.t('en', 'seconds', { n: 20 }), '20s');
});

test('t leaves unknown placeholders alone and works without values', () => {
  assert.equal(I18n.t('en', 'questionOf', { n: 1 }), 'Question 1 of {total}');
  assert.equal(I18n.t('en', 'next'), 'Next');
});

test('t falls back to English for unknown languages and to the key for unknown keys', () => {
  assert.equal(I18n.t('fr', 'next'), 'Next');
  assert.equal(I18n.t(undefined, 'next'), 'Next');
  assert.equal(I18n.t('en', 'noSuchKey'), 'noSuchKey');
  assert.equal(I18n.t('de', 'toString'), 'toString'); // inherited object properties are not translations
});

test('True and False have their own words in each language', () => {
  assert.deepEqual([I18n.t('en', 'true'), I18n.t('en', 'false')], ['True', 'False']);
  assert.deepEqual([I18n.t('de', 'true'), I18n.t('de', 'false')], ['Wahr', 'Falsch']);
  assert.deepEqual([I18n.t('ar', 'true'), I18n.t('ar', 'false')], ['صح', 'خطأ']);
});

test('only Arabic is right to left', () => {
  assert.equal(I18n.dirOf('ar'), 'rtl');
  assert.equal(I18n.dirOf('en'), 'ltr');
  assert.equal(I18n.dirOf('de'), 'ltr');
  assert.equal(I18n.dirOf(undefined), 'ltr');
});
