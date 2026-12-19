const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/play/logic');
const Avatar = require('../public/shared/avatar');
const { cleanAvatar } = require('../server/game/session');

test('the join code is read from the link, ignoring case and junk', () => {
  assert.equal(L.parseCode('?s=abc234'), 'ABC234');
  assert.equal(L.parseCode('?s=ABC234&x=1'), 'ABC234');
  for (const bad of ['', '?s=', '?s=ABC', '?s=ABC0O1', '?s=<script>', '?x=ABC234', null, undefined]) assert.equal(L.parseCode(bad), null, String(bad));
});
test('timer helper follows the server clock and never goes below 0', () => {
  const offset = L.clockOffset(10_000, 4_000); // server is 6 s ahead
  assert.equal(L.remainingMs(20_000, offset, 5_000), 9_000);
  assert.equal(L.remainingMs(20_000, offset, 99_000), 0);
});
test('result kinds', () => {
  assert.equal(L.resultKind({ mySelected: ['a'], myFraction: 1 }), 'correct');
  assert.equal(L.resultKind({ mySelected: ['a'], myFraction: 0.5 }), 'partial');
  assert.equal(L.resultKind({ mySelected: ['b'], myFraction: 0 }), 'wrong');
  assert.equal(L.resultKind({ mySelected: [], myFraction: 0 }), 'none');
  assert.equal(L.resultKind(null), 'none');
  for (const k of ['correct', 'partial', 'wrong', 'none']) assert.ok(L.RESULT_KEYS[k]);
});
test('rank change', () => {
  assert.deepEqual(L.rankChange({ rank: 2, prevRank: 5 }), { dir: 'up', by: 3 });
  assert.deepEqual(L.rankChange({ rank: 5, prevRank: 2 }), { dir: 'down', by: 3 });
  assert.deepEqual(L.rankChange({ rank: 2, prevRank: 2 }), { dir: 'same', by: 0 });
  assert.deepEqual(L.rankChange({ rank: 2, prevRank: null }), { dir: null, by: 0 });
  assert.deepEqual(L.rankChange(null), { dir: null, by: 0 });
});
test('leaderboard items: own row appended after a gap when outside the top', () => {
  const top = Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, name: `P${i}`, isMe: false }));
  const me = { rank: 25, name: 'Me', isMe: true };
  const items = L.leaderboardItems({ top, me, total: 40 });
  assert.equal(items.length, 12);
  assert.equal(items[10].kind, 'gap');
  assert.equal(items[11].row.name, 'Me');
  const next = L.leaderboardItems({ top, me: { rank: 11, name: 'Me', isMe: true }, total: 40 });
  assert.equal(next.length, 11); // directly after the list, no gap
  const inTop = L.leaderboardItems({ top: [{ ...top[0], isMe: true }], me: { ...top[0], isMe: true }, total: 1 });
  assert.equal(inTop.length, 1);
  assert.deepEqual(L.leaderboardItems(null), []);
});
test('previous order sorts by the old rank and keeps ties stable', () => {
  const rows = [{ name: 'a', prevRank: 3 }, { name: 'b', prevRank: 1 }, { name: 'c', prevRank: 1 }, { name: 'd', prevRank: null }];
  assert.deepEqual(L.previousOrder(rows).map((r) => r.name), ['b', 'c', 'a', 'd']);
});
test('error codes map to translated messages, unknown ones to a generic message', () => {
  const I18n = require('../public/shared/i18n');
  for (const code of ['name_taken', 'invalid_name', 'full', 'finished', 'rate_limited', 'too_late', 'not_accepting', 'no_session']) {
    assert.ok(I18n.STRINGS.en[L.errorKey(code)], code);
  }
  assert.equal(L.errorKey('whatever'), 'errGeneric');
  assert.equal(L.errorKey('__proto__'), 'errGeneric');
  assert.equal(L.errorKey('toString'), 'errGeneric');
});
test('saved place: round trip, damaged data and broken storage are all safe', () => {
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.equal(L.loadSaved(storage, 'ABC234'), null);
  L.save(storage, 'ABC234', { token: 't', name: 'Anna' });
  assert.deepEqual(L.loadSaved(storage, 'ABC234'), { token: 't', name: 'Anna' });
  L.clearSaved(storage, 'ABC234');
  assert.equal(L.loadSaved(storage, 'ABC234'), null);
  mem.set(L.storageKey('ABC234'), '{broken');
  assert.equal(L.loadSaved(storage, 'ABC234'), null);
  mem.set(L.storageKey('ABC234'), '{"token":5}');
  assert.equal(L.loadSaved(storage, 'ABC234'), null);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(L.loadSaved(broken, 'ABC234'), null);
  L.save(broken, 'ABC234', {});
  L.clearSaved(broken, 'ABC234');
});

// ---------- avatars
test('avatar: unknown values fall back to safe defaults', () => {
  assert.deepEqual(Avatar.normalize(null), { hat: 'none', pattern: 'plain', hatColor: Avatar.DEFAULT.hatColor, hatColor2: Avatar.DEFAULT.hatColor2 });
  const n = Avatar.normalize({ hat: 'crown', pattern: 'dots', hatColor: '#ABCDEF', hatColor2: 'red' });
  assert.deepEqual([n.hat, n.pattern, n.hatColor, n.hatColor2], ['crown', 'dots', '#abcdef', Avatar.DEFAULT.hatColor2]);
});
test('avatar: every hat and pattern draws an svg', () => {
  for (const hat of Avatar.HATS) {
    for (const pattern of Avatar.PATTERNS) {
      const s = Avatar.svg({ hat, pattern, hatColor: '#112233', hatColor2: '#445566' });
      assert.match(s, /^<svg [^>]*>.*<\/svg>$/s);
      if (hat !== 'none' && pattern !== 'plain') assert.match(s, /<pattern /);
    }
  }
});
test('avatar: hostile input can never put markup into the svg', () => {
  const evil = '"><script>alert(1)</script>';
  const s = Avatar.svg({ hat: evil, pattern: evil, hatColor: evil, hatColor2: evil }, { size: evil, label: evil });
  assert.ok(!/<script/i.test(s) && !s.includes('alert(1)<'));
  assert.ok(!s.includes('">'+'<script'));
  assert.match(s, /width="64"/);
});
test('avatar: two avatars on one page never share pattern ids', () => {
  const ids = new Set();
  for (let i = 0; i < 20; i++) ids.add(Avatar.svg({ hat: 'cap', pattern: 'dots' }).match(/id="(av\d+)"/)[1]);
  assert.equal(ids.size, 20);
});
test('server and browser accept the same hats and patterns', () => {
  for (const hat of Avatar.HATS) for (const pattern of Avatar.PATTERNS) {
    const kept = cleanAvatar({ hat, pattern, hatColor: '#112233', hatColor2: '#445566' });
    assert.deepEqual([kept.hat, kept.pattern], [hat, pattern]);
  }
});
