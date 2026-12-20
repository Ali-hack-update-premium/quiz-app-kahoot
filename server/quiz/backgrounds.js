// Uploaded quiz background images: stored under random names, type checked by file contents.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const files = require('../storage/files');
const store = require('./store');
const { BACKGROUND_RE, VIDEO_RE } = require('./validate');

const isStoredFile = (f) => BACKGROUND_RE.test(f) || VIDEO_RE.test(f);

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 40 * 1024 * 1024;

// Looks at the first bytes of the file, not at its name or the type the browser claims.
// SVG is deliberately not allowed: it can contain scripts.
function detectType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

// MP4 (an "ftyp" box at the start; QuickTime .mov is refused) or WebM (EBML header).
function detectVideoType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp' && buf.subarray(8, 12).toString('latin1') !== 'qt  ') return 'mp4';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return null;
}

function saveVideo(buffer) {
  const type = detectVideoType(buffer);
  if (!type) return null;
  const fileName = `${crypto.randomBytes(12).toString('hex')}.${type}`;
  fs.writeFileSync(files.resolveIn('backgrounds', fileName), buffer);
  return fileName;
}

function save(buffer) {
  const type = detectType(buffer);
  if (!type) return null;
  const fileName = `${crypto.randomBytes(12).toString('hex')}.${type}`;
  fs.writeFileSync(files.resolveIn('backgrounds', fileName), buffer);
  return fileName;
}

function exists(fileName) {
  return typeof fileName === 'string' && isStoredFile(fileName) && files.exists('backgrounds', fileName);
}

function remove(fileName) {
  if (typeof fileName === 'string' && isStoredFile(fileName)) files.remove('backgrounds', fileName);
}

// Deletes an image, unless another quiz still uses it.
function removeIfUnused(fileName) {
  if (!fileName) return;
  if (!store.backgroundsInUse().has(fileName)) remove(fileName);
}

// Uploaded but never saved into a quiz (the admin picked another image or left the page).
function pruneOrphans(minAgeMs = 24 * 60 * 60 * 1000) {
  const used = store.backgroundsInUse();
  const dir = files.DIRS.backgrounds;
  let removed = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!isStoredFile(f) || used.has(f)) continue;
    if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs >= minAgeMs) {
      remove(f);
      removed++;
    }
  }
  return removed;
}

module.exports = { MAX_BYTES, MAX_VIDEO_BYTES, detectType, detectVideoType, save, saveVideo, exists, remove, removeIfUnused, pruneOrphans };
