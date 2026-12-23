// Quiz templates live in plain text files: data/templates/<Title>.txt (the content is JSON).
// The file name is the quiz title, as chosen by the admin.
const fs = require('fs');
const files = require('../storage/files');

const DIR = 'templates';

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

// Titles that differ only by capital letters would collide on Windows and macOS, so we treat them as the same title everywhere.
const key = (name) => name.normalize('NFC').toLowerCase();
const fileNameFor = (title) => `${title}.txt`;

function findExisting(title) {
  const wanted = key(title);
  return files.list(DIR).find((f) => key(f.name) === wanted) || null;
}

function readFile(fileName) {
  const text = files.readText(DIR, fileName);
  try {
    return JSON.parse(text);
  } catch {
    throw httpError(422, 'ملف هذا الاختبار تالف ولا يمكن قراءته.', 'damaged');
  }
}

function list() {
  return files.list(DIR).map((f) => {
    try {
      const t = readFile(f.fileName);
      return {
        name: f.name,
        fileName: f.fileName,
        language: t.language,
        questionCount: Array.isArray(t.questions) ? t.questions.length : 0,
        background: t.background || null,
        createdAt: t.createdAt || null,
        modifiedAt: f.modifiedAt,
      };
    } catch {
      return { name: f.name, fileName: f.fileName, error: 'damaged', modifiedAt: f.modifiedAt };
    }
  });
}

function get(name) {
  const found = findExisting(files.sanitizeName(name));
  if (!found) throw httpError(404, 'لم يتم العثور على الاختبار.', 'not_found');
  return readFile(found.fileName);
}

function write(template) {
  files.writeText(DIR, fileNameFor(template.title), JSON.stringify(template, null, 2));
}

function create(template) {
  if (findExisting(template.title)) throw httpError(409, `يوجد اختبار باسم «${template.title}» بالفعل.`, 'exists');
  const now = new Date().toISOString();
  const saved = { ...template, createdAt: now, updatedAt: now };
  write(saved);
  return saved;
}

// Saves over an existing quiz. If the title changed, the file is renamed.
function save(name, template) {
  const old = findExisting(files.sanitizeName(name));
  if (!old) throw httpError(404, 'لم يتم العثور على الاختبار.', 'not_found');

  const clash = findExisting(template.title);
  if (clash && clash.fileName !== old.fileName) throw httpError(409, `يوجد اختبار باسم «${template.title}» بالفعل.`, 'exists');

  let createdAt;
  try {
    createdAt = readFile(old.fileName).createdAt;
  } catch {
    /* a damaged file is simply replaced */
  }
  const saved = { ...template, createdAt: createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };

  const newFileName = fileNameFor(saved.title);
  if (old.fileName !== newFileName) {
    // A rename (also for capital-letter-only changes) keeps this safe on case-insensitive disks.
    fs.renameSync(files.resolveIn(DIR, old.fileName), files.resolveIn(DIR, newFileName));
  }
  write(saved);
  return saved;
}

function remove(name) {
  const found = findExisting(files.sanitizeName(name));
  if (!found) throw httpError(404, 'لم يتم العثور على الاختبار.', 'not_found');
  let removed = null;
  try {
    removed = readFile(found.fileName);
  } catch {
    /* damaged files can still be deleted */
  }
  files.remove(DIR, found.fileName);
  return removed;
}

function duplicate(name) {
  const source = get(name);
  const base = source.title.slice(0, 80);
  let title = `${base} (نسخة)`;
  for (let n = 2; findExisting(title); n++) title = `${base} (نسخة ${n})`;
  return create({ ...source, title, createdAt: undefined, updatedAt: undefined });
}

// Picture files (backgrounds, question pictures, answer pictures) that at least one quiz still uses.
function backgroundsInUse() {
  const used = new Set();
  for (const f of files.list(DIR)) {
    let t;
    try {
      t = readFile(f.fileName);
    } catch {
      continue; // a damaged file cannot say what it uses
    }
    if (t.background) used.add(t.background);
    for (const q of Array.isArray(t.questions) ? t.questions : []) {
      if (q && q.image) used.add(q.image);
      if (q && q.video) used.add(q.video);
      for (const a of Array.isArray(q && q.answers) ? q.answers : []) if (a && a.image) used.add(a.image);
    }
  }
  return used;
}

module.exports = { list, get, create, save, remove, duplicate, backgroundsInUse, findExisting };
