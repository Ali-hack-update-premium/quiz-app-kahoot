// The admin password is written in the settings at the top of worker.js. A correct password gives a signed token
// (valid for a number of hours); the Pages site keeps it in the browser and sends it as "Authorization: Bearer ...".
const { settings, HttpError } = require('./util');

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(`${settings().SECRET}|${settings().ADMIN_PASSWORD}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

async function issueToken() {
  const expires = Date.now() + (settings().SESSION_HOURS || 12) * 3600e3;
  return `${expires}.${await hmac(`admin.${expires}`)}`;
}

async function isValidToken(token) {
  if (typeof token !== 'string') return false;
  const [expires, sig] = token.split('.');
  if (!expires || !sig || Number(expires) < Date.now()) return false;
  return sig === (await hmac(`admin.${expires}`));
}

async function requireAdmin(request) {
  const header = request.headers.get('Authorization') || '';
  if (!(await isValidToken(header.replace(/^Bearer\s+/i, '')))) throw new HttpError(401, 'Not authorized');
}

// Slows guessing down a little (the Worker has no memory between requests, so no lockout counter).
async function checkPassword(password) {
  await new Promise((r) => setTimeout(r, 300));
  const a = enc.encode(String(password || ''));
  const b = enc.encode(String(settings().ADMIN_PASSWORD));
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

module.exports = { issueToken, requireAdmin, checkPassword };
