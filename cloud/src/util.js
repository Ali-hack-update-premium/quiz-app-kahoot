// Small helpers shared by the Worker modules.
const settings = () => (typeof QUIZ_SETTINGS !== 'undefined' ? QUIZ_SETTINGS : globalThis.QUIZ_SETTINGS);

class HttpError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// The Pages site and the Worker have different addresses, so every answer carries CORS headers.
// (Requests use the Authorization header, never cookies, so "*" is fine.)
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range',
  'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
  'Access-Control-Max-Age': '86400',
};

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...headers } });

const randomHex = (bytes = 8) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, easy to read out loud
function randomCode(length = 6) {
  const u = crypto.getRandomValues(new Uint32Array(length));
  return [...u].map((n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');
}

const pad = (n) => String(n).padStart(2, '0');
// 2026-12-22_20-15-30 (UTC: a Worker has no time zone of its own)
const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}_${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}-${pad(d.getUTCSeconds())}`;
};

async function readJson(request, maxBytes = 2_000_000) {
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'The request is too large.');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'The request is not valid JSON.');
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

module.exports = { settings, HttpError, CORS, json, randomHex, randomCode, stamp, readJson, isPlainObject };
