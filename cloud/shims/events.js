// Tiny EventEmitter for the Worker (the real "events" module is a Node thing).
class EventEmitter {
  constructor() {
    this._h = new Map();
  }
  on(name, fn) {
    if (!this._h.has(name)) this._h.set(name, []);
    this._h.get(name).push(fn);
    return this;
  }
  once(name, fn) {
    const wrap = (...a) => {
      this.off(name, wrap);
      fn(...a);
    };
    return this.on(name, wrap);
  }
  off(name, fn) {
    this._h.set(name, (this._h.get(name) || []).filter((f) => f !== fn));
    return this;
  }
  emit(name, ...args) {
    for (const f of [...(this._h.get(name) || [])]) f(...args);
    return (this._h.get(name) || []).length > 0;
  }
  removeAllListeners() {
    this._h.clear();
    return this;
  }
}
module.exports = EventEmitter;
module.exports.EventEmitter = EventEmitter;
