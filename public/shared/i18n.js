// Text shown to players (and in the preview) in the quiz language: English, German or Arabic.
// To add a word, add the key to ALL three languages. A test checks that none is missing.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.I18n = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STRINGS = {
    en: {
      true: 'True',
      false: 'False',
      next: 'Next',
      previous: 'Previous',
      restart: 'Start over',
      previewMode: 'Preview mode',
      questionOf: 'Question {n} of {total}',
      selectAll: 'Select all that apply',
      submit: 'Submit',
      timeUp: 'Time is up',
      correctAnswers: 'Correct answers',
      seconds: '{n}s',
      weightPoints: '{n} points',
      previewHint: 'Pick an answer to see how a player would see this question.',
      finished: 'End of quiz',
      noQuestions: 'This quiz has no questions.',
    },
    de: {
      true: 'Wahr',
      false: 'Falsch',
      next: 'Weiter',
      previous: 'Zurück',
      restart: 'Von vorn beginnen',
      previewMode: 'Vorschau',
      questionOf: 'Frage {n} von {total}',
      selectAll: 'Alle zutreffenden Antworten auswählen',
      submit: 'Absenden',
      timeUp: 'Die Zeit ist abgelaufen',
      correctAnswers: 'Richtige Antworten',
      seconds: '{n} s',
      weightPoints: '{n} Punkte',
      previewHint: 'Wähle eine Antwort, um zu sehen, wie ein Spieler diese Frage sieht.',
      finished: 'Ende des Quiz',
      noQuestions: 'Dieses Quiz hat keine Fragen.',
    },
    ar: {
      true: 'صح',
      false: 'خطأ',
      next: 'التالي',
      previous: 'السابق',
      restart: 'البدء من جديد',
      previewMode: 'وضع المعاينة',
      questionOf: 'السؤال {n} من {total}',
      selectAll: 'اختر كل الإجابات الصحيحة',
      submit: 'إرسال',
      timeUp: 'انتهى الوقت',
      correctAnswers: 'الإجابات الصحيحة',
      seconds: '{n} ث',
      weightPoints: '{n} نقطة',
      previewHint: 'اختر إجابة لترى كيف سيرى اللاعب هذا السؤال.',
      finished: 'نهاية الاختبار',
      noQuestions: 'هذا الاختبار لا يحتوي على أسئلة.',
    },
  };

  const LANGUAGES = Object.keys(STRINGS);
  const RTL = ['ar'];

  // t('de', 'questionOf', { n: 2, total: 5 }) -> "Frage 2 von 5". Unknown languages and keys fall back to English, then to the key.
  function t(lang, key, vars) {
    const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
    const table = own(STRINGS, lang) ? STRINGS[lang] : STRINGS.en;
    let text = own(table, key) ? table[key] : own(STRINGS.en, key) ? STRINGS.en[key] : undefined;
    if (text === undefined) return key;
    if (vars) text = text.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
    return text;
  }

  const dirOf = (lang) => (RTL.includes(lang) ? 'rtl' : 'ltr');

  return { STRINGS, LANGUAGES, t, dirOf };
});
