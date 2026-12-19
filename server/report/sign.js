// Reports are signed by the server, so the PDF endpoint only turns genuine results into PDFs.
// Without this, anyone could post an invented result and get an official-looking PDF with the logo.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('../storage/db');

const KEY_FILE = path.join(DATA_DIR, 'report.key');
let key = null;

function getKey() {
  if (key) return key;
  try {
    key = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
    if (key.length === 32) return key;
  } catch {
    /* first start: create one below */
  }
  key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
  return key;
}

const mac = (report) => crypto.createHmac('sha256', getKey()).update(JSON.stringify(report)).digest('base64url');

function sign(report) {
  return mac(report);
}

function verify(report, sig) {
  if (typeof sig !== 'string' || sig.length > 100 || !report || typeof report !== 'object') return false;
  const a = Buffer.from(mac(report));
  const b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { sign, verify };
