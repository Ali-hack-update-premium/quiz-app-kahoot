// Small pure helpers for the player page (kept apart from the page code so they can be tested in Node).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlayLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CODE = /^[A-Z2-9]{6}$/;

  // "?s=abc234" -> "ABC234", anything else -> null
  function parseCode(search) {
    const raw = new URLSearchParams(String(search || '')).get('s');
    const code = String(raw || '').trim().toUpperCase();
    return CODE.test(code) ? code : null;
  }

  // Phones and the server disagree a little about the time. offset = server time - local time.
  const clockOffset = (serverNow, localNow) => serverNow - localNow;
  const remainingMs = (endsAt, offset, localNow) => Math.max(0, endsAt - (localNow + offset));

  // How did the player do on the question that was just revealed?
  function resultKind(reveal) {
    if (!reveal) return 'none';
    const answered = reveal.myAnswered !== undefined ? reveal.myAnswered : Boolean(reveal.mySelected && reveal.mySelected.length);
    if (!answered) return 'none';
    if (reveal.myFraction >= 1) return 'correct';
    if (reveal.myFraction > 0) return 'partial';
    return 'wrong';
  }
  const RESULT_KEYS = { correct: 'resultCorrect', partial: 'resultPartial', wrong: 'resultWrong', none: 'resultNone' };

  // Movement since the last question: { dir: 'up' | 'down' | 'same' | null, by }
  function rankChange(me) {
    if (!me || me.prevRank == null || me.rank == null) return { dir: null, by: 0 };
    if (me.rank < me.prevRank) return { dir: 'up', by: me.prevRank - me.rank };
    if (me.rank > me.prevRank) return { dir: 'down', by: me.rank - me.prevRank };
    return { dir: 'same', by: 0 };
  }

  // Top 10 plus the player's own row (after a gap when they are not in the top list).
  function leaderboardItems(lb) {
    if (!lb) return [];
    const items = lb.top.map((row) => ({ kind: 'row', row }));
    const inTop = lb.top.some((r) => r.isMe);
    if (!inTop && lb.me) {
      if (lb.me.rank > lb.top.length + 1) items.push({ kind: 'gap' });
      items.push({ kind: 'row', row: lb.me });
    }
    return items;
  }

  // The rows in the order they had before the last question (for the movement animation).
  function previousOrder(rows) {
    return rows
      .map((row, i) => ({ row, i }))
      .sort((a, b) => (a.row.prevRank ?? Infinity) - (b.row.prevRank ?? Infinity) || a.i - b.i)
      .map((x) => x.row);
  }

  const ERROR_KEYS = {
    name_taken: 'errNameTaken',
    invalid_name: 'errInvalidName',
    full: 'errFull',
    finished: 'errFinished',
    rate_limited: 'errRateLimited',
    too_late: 'errTooLate',
    not_accepting: 'errNotAccepting',
    no_session: 'quizNotFound',
  };
  const errorKey = (code) => (Object.prototype.hasOwnProperty.call(ERROR_KEYS, code) ? ERROR_KEYS[code] : 'errGeneric');

  // Where the player's place is remembered, so a reload or a locked phone does not lose it.
  const storageKey = (code) => `quiz.player.${code}`;
  function loadSaved(storage, code) {
    try {
      const v = JSON.parse(storage.getItem(storageKey(code)));
      return v && typeof v.token === 'string' ? v : null;
    } catch {
      return null;
    }
  }
  function save(storage, code, data) {
    try {
      storage.setItem(storageKey(code), JSON.stringify(data));
    } catch {
      /* private mode or full storage: the quiz still works, just without reconnecting after a reload */
    }
  }
  function clearSaved(storage, code) {
    try {
      storage.removeItem(storageKey(code));
    } catch {
      /* ignore */
    }
  }
  const reportKey = (sessionName) => `quiz.report.${sessionName}`;

  return { parseCode, clockOffset, remainingMs, resultKind, RESULT_KEYS, rankChange, leaderboardItems, previousOrder, errorKey, loadSaved, save, clearSaved, storageKey, reportKey };
});
