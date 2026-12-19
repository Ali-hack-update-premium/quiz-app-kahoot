// A clock that only moves when a test says so: advance(ms) runs every timer that comes due, in order.
function createFakeClock(start = 1_700_000_000_000) {
  let now = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let due = null;
        for (const [id, t] of timers) if (t.at <= target && (!due || t.at < due.t.at)) due = { id, t };
        if (!due) break;
        timers.delete(due.id);
        now = Math.max(now, due.t.at);
        due.t.fn();
      }
      now = target;
    },
    pending: () => timers.size,
  };
}
module.exports = { createFakeClock };
