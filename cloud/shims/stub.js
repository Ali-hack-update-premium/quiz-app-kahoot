// Node-only modules (fs, path, url ...) that some libraries load but never really use in the Worker / browser.
const fail = () => { throw new Error('not available here'); };
const join = (...p) => p.filter(Boolean).join('/').replace(/\/+/g, '/');
const base = { sep: '/', join, resolve: join, normalize: (p) => p, dirname: (p) => String(p).replace(/\/[^/]*$/, '') || '/', basename: (p) => String(p).split('/').pop(), extname: (p) => (/\.[^./]+$/.exec(p) || [''])[0], isAbsolute: (p) => String(p).startsWith('/'), relative: (a, b) => b, fileURLToPath: (u) => String(u), pathToFileURL: (p) => ({ href: String(p) }), existsSync: () => false };
module.exports = new Proxy(base, { get: (t, k) => (k in t ? t[k] : k === '__esModule' ? false : k === 'then' ? undefined : fail), has: () => true });
