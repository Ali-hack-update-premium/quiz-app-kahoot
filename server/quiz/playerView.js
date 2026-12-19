// The version of a quiz that players (and the preview) see: formatting removed, plain text only.
// Correct answers are left out unless explicitly requested (the admin preview asks for them, players never get them).
const { toPlainText } = require('./richtext');

const RTL_LANGUAGES = ['ar'];
const directionFor = (language) => (RTL_LANGUAGES.includes(language) ? 'rtl' : 'ltr');

function toPlayerQuiz(template, { includeCorrect = false } = {}) {
  return {
    title: template.title,
    language: template.language,
    dir: directionFor(template.language),
    background: template.background ? `/backgrounds/${template.background}` : null, // null means "use the default background"
    questions: template.questions.map((q) => ({
      id: q.id,
      type: q.type,
      text: toPlainText(q.text),
      multiple: q.answers.filter((a) => a.correct).length > 1, // "select all that apply"
      answers: q.answers.map((a) => ({
        id: a.id,
        text: q.type === 'tf' ? '' : toPlainText(a.text), // True/False labels come from the language files
        ...(includeCorrect ? { correct: a.correct } : {}),
      })),
      timeLimitSec: q.timeLimitSec,
      weight: q.weight,
    })),
  };
}

module.exports = { toPlayerQuiz, directionFor };
