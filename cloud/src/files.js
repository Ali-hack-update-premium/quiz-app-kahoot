// Pictures and videos in the Supabase storage bucket. Type checked by the first bytes of the file, never by its name.
const db = require('./supabase');
const { randomHex, HttpError } = require('./util');
const templates = require('./templates');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 40 * 1024 * 1024;
const FILE_RE = /^[a-f0-9]{24}\.(?:jpg|png|webp|mp4|webm)$/;
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };

const ascii = (u8, from, to) => String.fromCharCode(...u8.subarray(from, to));

// SVG is deliberately not allowed: it can contain scripts.
function detectImage(u8) {
  if (u8.length < 12) return null;
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'jpg';
  if (u8[0] === 0x89 && ascii(u8, 1, 4) === 'PNG' && u8[4] === 0x0d && u8[5] === 0x0a && u8[6] === 0x1a && u8[7] === 0x0a) return 'png';
  if (ascii(u8, 0, 4) === 'RIFF' && ascii(u8, 8, 12) === 'WEBP') return 'webp';
  return null;
}

// MP4 (an "ftyp" box at the start; QuickTime .mov is refused) or WebM (EBML header).
function detectVideo(u8) {
  if (u8.length < 16) return null;
  if (ascii(u8, 4, 8) === 'ftyp' && ascii(u8, 8, 12) !== 'qt  ') return 'mp4';
  if (u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) return 'webm';
  return null;
}

// formData: a file field named "file"
async function upload(request, kind) {
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, 'فشل الرفع. أرسل ملفًا واحدًا فقط في الحقل "file".');
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, kind === 'video' ? 'اختر ملف فيديو لرفعه.' : 'اختر ملف صورة لرفعه.');
  const limit = kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (file.size > limit) throw new HttpError(413, kind === 'video' ? 'الفيديو كبير جدًا. الحد الأقصى 40 ميغابايت.' : 'الصورة كبيرة جدًا. الحد الأقصى 5 ميغابايت.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = (kind === 'video' ? detectVideo : detectImage)(bytes);
  if (!type) throw new HttpError(400, kind === 'video' ? 'يُسمح فقط بفيديوهات MP4 أو WebM.' : 'يُسمح فقط بصور JPG أو PNG أو WebP.');
  const name = `${randomHex(12)}.${type}`;
  await db.storagePut(name, bytes, TYPES[type]);
  return name;
}

const exists = async () => new Set((await db.storageList()).map((f) => f.name));

// Deletes the files that no quiz uses any more (called after a quiz was saved or deleted).
async function removeUnused(candidates) {
  const list = [...candidates].filter((f) => FILE_RE.test(f));
  if (!list.length) return;
  const used = await templates.backgroundsInUse();
  await db.storageRemove(list.filter((f) => !used.has(f)));
}

module.exports = { FILE_RE, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, upload, exists, removeUnused, detectImage, detectVideo };
