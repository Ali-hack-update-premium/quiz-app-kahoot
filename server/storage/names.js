// Pure helper shared by the Node server and the cloud Worker (no file system here).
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
    const err = new Error('اسم غير صالح');
    err.status = 400;
    throw err;
  }
  return name;
}

module.exports = { sanitizeName };
