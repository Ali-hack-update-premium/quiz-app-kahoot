// One date and time format for the whole app: dd/mm/yyyy - hh:mm (24 hours, the computer's own time zone).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DateTime = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const two = (n) => String(n).padStart(2, '0');

  function toDate(value) {
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // format('2026-12-19T15:53:52Z') -> "19/12/2026 - 16:53" (in Berlin in winter). Empty text for a missing or invalid value.
  function format(value) {
    const d = value === null || value === undefined || value === '' ? null : toDate(value);
    if (!d) return '';
    return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} - ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  function time(value) {
    const d = toDate(value);
    return d ? `${two(d.getHours())}:${two(d.getMinutes())}` : '';
  }

  return { format, time };
});
