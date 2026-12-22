// The quiz with its correct answers, without a session: turns the solved quiz (toPlayerQuiz with includeCorrect)
// into the shape buildPdf() draws. Runs on the server and, in the cloud version, in the admin's browser.
function answerKey(quiz) {
  return {
    version: 1,
    answerKey: true,
    quiz: { title: quiz.title, language: quiz.language, dir: quiz.dir },
    questions: quiz.questions.map((q, k) => ({
      number: k + 1,
      type: q.type,
      text: q.type === 'fill' ? q.text.replace(/\[\[\d{1,2}\]\]/g, '_____') : q.text,
      multiple: q.multiple,
      hasVideo: Boolean(q.video),
      weight: q.weight,
      detail: q.detail || null,
      answers: q.answers.map((a) => ({ id: a.id, text: a.text, correct: Boolean(a.correct), selected: false })),
    })),
  };
}

module.exports = { answerKey };
