const { test } = require('node:test');
const assert = require('node:assert/strict');
const DateTime = require('../public/shared/datetime');

test('dates are written dd/mm/yyyy - hh:mm', () => {
  const d = new Date(2026, 0, 5, 7, 3); // local time: 5 January 2026, 07:03
  assert.equal(DateTime.format(d), '05/01/2026 - 07:03');
  assert.equal(DateTime.format(d.toISOString()), '05/01/2026 - 07:03');
  assert.equal(DateTime.format(d.getTime()), '05/01/2026 - 07:03');
  assert.equal(DateTime.format(new Date(2026, 11, 31, 23, 59)), '31/12/2026 - 23:59');
  assert.equal(DateTime.format(new Date(2026, 5, 1, 0, 0)), '01/06/2026 - 00:00');
});
test('time alone is hh:mm', () => {
  assert.equal(DateTime.time(new Date(2026, 0, 5, 7, 3)), '07:03');
});
test('missing or invalid values give empty text', () => {
  for (const v of [null, undefined, '', 'nonsense', NaN]) assert.equal(DateTime.format(v), '');
});
