const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./db');

const DIRS = {
  templates: path.join(DATA_DIR, 'templates'),
  sessions: path.join(DATA_DIR, 'sessions'),
  backgrounds: path.join(DATA_DIR, 'backgrounds'),
};
Object.values(DIRS).forEach((d) => fs.mkdirSync(d, { recursive: true }));

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Turns any user-supplied title into a safe file name (no extension).
// Throws if nothing usable is left.
function sanitizeName(input, maxLen = 100) {
  let name = String(input ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '');
  if (name.length > maxLen) name = name.slice(0, maxLen).trim();
  if (!name || RESERVED.test(name)) {
    const err = new Error('Invalid name');
    err.status = 400;
    throw err;
  }
  return name;
}

// Resolves a file inside one of the data folders and refuses path traversal.
function resolveIn(dirKey, fileName) {
  const dir = DIRS[dirKey];
  const full = path.resolve(dir, fileName);
  if (path.dirname(full) !== path.resolve(dir)) {
    const err = new Error('Invalid path');
    err.status = 400;
    throw err;
  }
  return full;
}

function writeText(dirKey, fileName, content) {
  const full = resolveIn(dirKey, fileName);
  const tmp = `${full}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, full); // atomic replace, no half-written files
  return full;
}

function readText(dirKey, fileName) {
  return fs.readFileSync(resolveIn(dirKey, fileName), 'utf8');
}

function exists(dirKey, fileName) {
  return fs.existsSync(resolveIn(dirKey, fileName));
}

function remove(dirKey, fileName) {
  const full = resolveIn(dirKey, fileName);
  if (fs.existsSync(full)) fs.unlinkSync(full);
}

function list(dirKey, ext = '.txt') {
  return fs
    .readdirSync(DIRS[dirKey])
    .filter((f) => f.endsWith(ext))
    .map((f) => {
      const st = fs.statSync(path.join(DIRS[dirKey], f));
      return { fileName: f, name: f.slice(0, -ext.length), modifiedAt: st.mtime.toISOString(), size: st.size };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

module.exports = { DIRS, sanitizeName, resolveIn, writeText, readText, exists, remove, list };
