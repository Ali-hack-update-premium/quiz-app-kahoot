// A small stand-in for Supabase (PostgREST + Storage) for the tests of the cloud Worker. It implements exactly the
// calls cloud/src/supabase.js makes: filters (eq neq gt gte lt lte in ilike is or), select, order, limit, offset,
// count, insert / ignore-duplicates / merge-duplicates, patch, delete, and the storage bucket with Range requests.
// Behaviour follows PostgREST as documented; the real thing is checked with `npm run cloud:check`.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PKS = { templates: ['name'], sessions: ['code'], players: ['id'], answers: ['code', 'player_id', 'qidx'], results: ['name'], feedback: ['id'], error_log: ['id'] };
const UNIQUE = { players: [['token'], ['code', 'name_key']] };
const IDENTITY = new Set(['feedback', 'error_log']);
const NOW_DEFAULT = { feedback: 'created_at', error_log: 'created_at', templates: 'modified_at', sessions: 'created_at' };

// The real columns, read from cloud/schema.sql: like Postgres, a name that is not there is an error (42703 / PGRST204).
const SCHEMA = fs.readFileSync(path.join(__dirname, '../cloud/schema.sql'), 'utf8');
const COLUMNS = {};
for (const [, table, body] of SCHEMA.matchAll(/create table if not exists (\w+) \(([\s\S]*?)\n\);/g)) {
  COLUMNS[table] = new Map([...body.matchAll(/^  (?!primary key)(\w+)\s+(\w+)/gm)].map((m) => [m[1], m[2]]));
}
const RESERVED = ['select', 'order', 'limit', 'offset', 'on_conflict', 'or'];

function unknownColumn(table, params, rows) {
  const used = [];
  for (const [k, v] of params) {
    if (k === 'select' || k === 'on_conflict') used.push(...v.split(',').map((c) => c.trim()).filter((c) => c !== '*'));
    else if (k === 'order') used.push(...v.split(',').map((o) => o.split('.')[0]));
    else if (k === 'or') used.push(...v.replace(/^\(|\)$/g, '').split(',').map((p) => p.split('.')[0]));
    else if (!RESERVED.includes(k)) used.push(k);
  }
  for (const r of rows) used.push(...Object.keys(r));
  return used.find((c) => !COLUMNS[table].has(c));
}

function create({ key = 'test-service-key', latencyMs = 0 } = {}) {
  const tables = Object.fromEntries(Object.keys(PKS).map((t) => [t, []]));
  const files = new Map(); // name -> { bytes, type }
  const seq = { feedback: 0, error_log: 0 };
  const stats = { requests: 0, byTable: {} };

  const coerce = (colValue, text) => {
    if (typeof colValue === 'number') return Number(text);
    if (typeof colValue === 'boolean') return text === 'true';
    return text;
  };
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  function test(row, col, expr) {
    const dot = expr.indexOf('.');
    const op = expr.slice(0, dot);
    const raw = expr.slice(dot + 1);
    const v = row[col];
    switch (op) {
      case 'eq': return v !== undefined && v !== null && String(v) === raw;
      case 'neq': return String(v) !== raw;
      case 'gt': return cmp(v, coerce(v, raw)) > 0;
      case 'gte': return cmp(v, coerce(v, raw)) >= 0;
      case 'lt': return cmp(v, coerce(v, raw)) < 0;
      case 'lte': return cmp(v, coerce(v, raw)) <= 0;
      case 'in': return raw.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(v));
      case 'ilike': {
        const re = new RegExp(`^${raw.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
        return v !== null && v !== undefined && re.test(String(typeof v === 'object' ? JSON.stringify(v) : v));
      }
      case 'is': return raw === 'null' ? v === null || v === undefined : String(v) === raw;
      default: throw new Error(`fake supabase: unsupported operator ${op}`);
    }
  }

  function matcher(params) {
    const conds = [];
    for (const [col, expr] of params) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(col)) continue;
      if (col === 'or') {
        const parts = expr.replace(/^\(|\)$/g, '').split(',').map((p) => {
          const [c, ...rest] = p.split('.');
          return [c, rest.join('.')];
        });
        conds.push((row) => parts.some(([c, e]) => test(row, c, e)));
      } else conds.push((row) => test(row, col, expr));
    }
    return (row) => conds.every((c) => c(row));
  }

  const pick = (row, select) => {
    if (!select || select === '*') return row;
    const out = {};
    for (const c of select.split(',')) out[c.trim()] = row[c.trim()];
    return out;
  };

  function orderRows(rows, order) {
    if (!order) return rows;
    const keys = order.split(',').map((o) => { const [c, d] = o.split('.'); return [c, d === 'desc' ? -1 : 1]; });
    return [...rows].sort((a, b) => { for (const [c, d] of keys) { const r = cmp(a[c], b[c]) * d; if (r) return r; } return 0; });
  }

  const samePk = (t, a, b) => PKS[t].every((c) => String(a[c]) === String(b[c]));
  const violates = (t, row, ignore) => (UNIQUE[t] || []).some((cols) => tables[t].some((r) => r !== ignore && cols.every((c) => r[c] === row[c])));

  function fill(t, row) {
    const r = { ...row };
    if (IDENTITY.has(t) && r.id === undefined) r.id = ++seq[t];
    if (NOW_DEFAULT[t] && r[NOW_DEFAULT[t]] === undefined) r[NOW_DEFAULT[t]] = new Date().toISOString();
    return r;
  }

  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const pgError = (res, status, code, message) => json(res, status, { code, message });

  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks);
  }

  async function rest(req, res, table, url) {
    if (!tables[table]) return pgError(res, 404, '42P01', `relation "${table}" does not exist`);
    stats.byTable[table] = (stats.byTable[table] || 0) + 1;
    const params = [...url.searchParams.entries()];
    const prefer = String(req.headers.prefer || '');
    const wantRows = prefer.includes('return=representation');
    const select = url.searchParams.get('select');
    const rows = tables[table];
    const body = (await readBody(req)).toString();
    const payload = body ? JSON.parse(body) : null;
    const bad = unknownColumn(table, params, payload ? [].concat(payload) : []);
    if (bad) return pgError(res, 400, '42703', `column ${table}.${bad} does not exist`);
    for (const r of payload ? [].concat(payload) : []) {
      for (const [c, v] of Object.entries(r)) {
        if (/^(int|bigint)$/.test(COLUMNS[table].get(c)) && v !== null && !Number.isInteger(v)) return pgError(res, 400, '22P02', `invalid input syntax for type ${COLUMNS[table].get(c)}: "${v}"`);
      }
    }

    if (req.method === 'GET') {
      const matched = orderRows(rows.filter(matcher(params)), url.searchParams.get('order'));
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : Infinity;
      const page = matched.slice(offset, offset + limit).map((r) => pick(r, select));
      const headers = prefer.includes('count=exact') ? { 'Content-Range': `${page.length ? offset : '*'}-${offset + Math.max(0, page.length - 1)}/${matched.length}` } : {};
      return json(res, 200, page, headers);
    }

    if (req.method === 'POST') {
      const list = (Array.isArray(payload) ? payload : [payload]).map((r) => fill(table, r));
      const merge = prefer.includes('merge-duplicates');
      const ignore = prefer.includes('ignore-duplicates');
      const out = [];
      for (const row of list) {
        const existing = rows.find((r) => samePk(table, r, row));
        if (existing && merge) { Object.assign(existing, row); out.push(existing); continue; }
        if (existing && ignore) continue;
        if (existing || violates(table, row)) return pgError(res, 409, '23505', `duplicate key value violates unique constraint on ${table}`);
        rows.push(row);
        out.push(row);
      }
      return wantRows ? json(res, 201, out.map((r) => pick(r, select))) : json(res, 201);
    }
    if (req.method === 'PATCH') {
      const changed = rows.filter(matcher(params));
      for (const r of changed) {
        const next = { ...r, ...payload };
        if (violates(table, next, r)) return pgError(res, 409, '23505', 'duplicate key value');
        Object.assign(r, payload);
      }
      return wantRows ? json(res, 200, changed.map((r) => pick(r, select))) : json(res, 204);
    }
    if (req.method === 'DELETE') {
      const gone = rows.filter(matcher(params));
      tables[table] = rows.filter((r) => !gone.includes(r));
      return wantRows ? json(res, 200, gone) : json(res, 204);
    }
    return pgError(res, 405, '405', 'method');
  }

  async function storage(req, res, url) {
    const m = /^\/storage\/v1\/object\/(?:(public)\/)?(?:(list)\/)?backgrounds(?:\/(.*))?$/.exec(url.pathname);
    if (!m) return json(res, 404, { message: 'not found' });
    const [, isPublic, isList, rawName] = m;
    const name = rawName ? decodeURIComponent(rawName) : '';
    if (isList && req.method === 'POST') return json(res, 200, [...files.keys()].map((n) => ({ name: n, created_at: new Date().toISOString() })));
    if (req.method === 'POST') { files.set(name, { bytes: await readBody(req), type: req.headers['content-type'] || 'application/octet-stream' }); return json(res, 200, { Key: `backgrounds/${name}` }); }
    if (req.method === 'DELETE' && !name) { for (const n of JSON.parse((await readBody(req)).toString()).prefixes) files.delete(n); return json(res, 200, []); }
    if (req.method === 'GET' && isPublic) {
      const f = files.get(name);
      if (!f) return json(res, 404, { message: 'Object not found' });
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (range) {
        const start = range[1] === '' ? 0 : Number(range[1]);
        const end = range[2] === '' ? f.bytes.length - 1 : Math.min(Number(range[2]), f.bytes.length - 1);
        res.writeHead(206, { 'Content-Type': f.type, 'Content-Range': `bytes ${start}-${end}/${f.bytes.length}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
        return res.end(f.bytes.subarray(start, end + 1));
      }
      res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.bytes.length, 'Accept-Ranges': 'bytes' });
      return res.end(f.bytes);
    }
    return json(res, 405, { message: 'method' });
  }

  const server = http.createServer(async (req, res) => {
    try {
      stats.requests += 1;
      if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
      const url = new URL(req.url, 'http://x');
      const isPublicFile = url.pathname.startsWith('/storage/v1/object/public/');
      if (!isPublicFile && (req.headers.apikey !== key || (req.headers.authorization && req.headers.authorization !== `Bearer ${key}`))) return json(res, 401, { message: 'Invalid API key' });
      if (url.pathname.startsWith('/rest/v1/')) return await rest(req, res, url.pathname.slice('/rest/v1/'.length), url);
      if (url.pathname.startsWith('/storage/v1/')) return await storage(req, res, url);
      return json(res, 404, { message: 'not found' });
    } catch (err) {
      json(res, 500, { message: String(err.stack || err) });
    }
  });

  return {
    key,
    tables,
    files,
    stats,
    start: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`))),
    stop: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

module.exports = { create };
