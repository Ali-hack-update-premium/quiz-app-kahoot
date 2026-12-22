// Talks to Supabase with plain fetch: the database through its REST interface (PostgREST) and the file storage.
// The keys come from the settings block at the top of worker.js.
const settings = () => (typeof QUIZ_SETTINGS !== 'undefined' ? QUIZ_SETTINGS : globalThis.QUIZ_SETTINGS);

class SupabaseError extends Error {
  constructor(status, message, pg) {
    super(message);
    this.status = status;
    this.pg = pg || null; // Postgres error code, e.g. 23505 = duplicate
  }
}

const authHeaders = (extra = {}) => {
  const key = settings().SUPABASE_KEY;
  // New-style keys (sb_secret_...) are not JWTs: they go in the apikey header only.
  return { apikey: key, ...(String(key).startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }), ...extra };
};
const base = () => String(settings().SUPABASE_URL).replace(/\/+$/, '');

// { select:'a,b', code:'eq.X', order:'at.desc', limit:5 } -> "select=a%2Cb&code=eq.X&order=at.desc&limit=5"
function qs(params = {}) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

async function call(table, { method = 'GET', params, body, prefer, headers = {} } = {}) {
  const url = `${base()}/rest/v1/${table}${params && Object.keys(params).length ? `?${qs(params)}` : ''}`;
  const res = await fetch(url, {
    method,
    headers: authHeaders({ 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}), ...headers }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    let info = {};
    try {
      info = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    throw new SupabaseError(res.status, info.message || text || `Supabase answered ${res.status}`, info.code);
  }
  return { res, data: text ? JSON.parse(text) : null };
}

const PAGE = 1000; // PostgREST answers at most 1000 rows at a time by default

// All rows that match, page by page.
async function selectAll(table, params = {}) {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data } = await call(table, { params: { ...params, limit: PAGE, offset } });
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}

async function select(table, params = {}) {
  return (await call(table, { params })).data;
}

const COUNT_COLUMN = { templates: 'name', results: 'name', feedback: 'id', error_log: 'id' }; // the other tables have "code"

async function count(table, params = {}) {
  const { res } = await call(table, { params: { ...params, select: COUNT_COLUMN[table] || 'code', limit: 1 }, prefer: 'count=exact' });
  const range = res.headers.get('content-range') || '';
  return Number(range.split('/')[1]) || 0;
}

// rows that were really inserted come back; with ignoreDuplicates a duplicate gives []
async function insert(table, rows, { ignoreDuplicates = false, onConflict } = {}) {
  const prefer = ['return=representation', ignoreDuplicates ? 'resolution=ignore-duplicates' : null].filter(Boolean).join(',');
  const { data } = await call(table, { method: 'POST', params: onConflict ? { on_conflict: onConflict } : undefined, body: rows, prefer });
  return data;
}

async function upsert(table, rows, { onConflict } = {}) {
  const { data } = await call(table, { method: 'POST', params: onConflict ? { on_conflict: onConflict } : undefined, body: rows, prefer: 'return=representation,resolution=merge-duplicates' });
  return data;
}

// returns the rows that were changed ([] when the filter matched nothing)
async function update(table, params, patch) {
  return (await call(table, { method: 'PATCH', params, body: patch, prefer: 'return=representation' })).data;
}

async function remove(table, params) {
  return (await call(table, { method: 'DELETE', params, prefer: 'return=representation' })).data;
}

// ---------- file storage (bucket "backgrounds", public)
const BUCKET = 'backgrounds';

async function storagePut(file, bytes, contentType) {
  const res = await fetch(`${base()}/storage/v1/object/${BUCKET}/${encodeURIComponent(file)}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': contentType, 'x-upsert': 'true' }),
    body: bytes,
  });
  if (!res.ok) throw new SupabaseError(res.status, `Saving the file failed: ${await res.text()}`);
}

// A Response for the browser, passing the Range header on so videos can seek.
async function storageGet(file, range) {
  return fetch(`${base()}/storage/v1/object/public/${BUCKET}/${encodeURIComponent(file)}`, { headers: range ? { Range: range } : {} });
}

async function storageRemove(files) {
  if (!files.length) return;
  const res = await fetch(`${base()}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: files }) });
  if (!res.ok) throw new SupabaseError(res.status, `Deleting files failed: ${await res.text()}`);
}

async function storageList() {
  const res = await fetch(`${base()}/storage/v1/object/list/${BUCKET}`, { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefix: '', limit: 1000, offset: 0 }) });
  if (!res.ok) throw new SupabaseError(res.status, `Listing files failed: ${await res.text()}`);
  return (await res.json()).map((o) => ({ name: o.name, createdAt: o.created_at || null }));
}

module.exports = { SupabaseError, select, selectAll, count, insert, upsert, update, remove, storagePut, storageGet, storageRemove, storageList };
