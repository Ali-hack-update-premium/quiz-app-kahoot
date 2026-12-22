// Node-only modules that sanitize-html / postcss load but never really use when parsing a style attribute.
const fn = () => { throw new Error('not available in the Worker'); };
module.exports = new Proxy(function () {}, { get: (t, k) => (k === '__esModule' ? false : k === 'sep' ? '/' : fn), apply: fn });
