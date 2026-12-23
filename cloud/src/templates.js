// Quiz templates in the "templates" table. Same rules as the files of the Node version: the title is the name, titles
// that differ only by capital letters are the same title.
const db = require('./supabase');
const { HttpError } = require('./util');
const { sanitizeName } = require('../../server/storage/names');

const key = (name) => String(name).normalize('NFC').toLowerCase();

async function all() {
  return db.selectAll('templates', { select: 'name,data,modified_at', order: 'name.asc' });
}

async function findExisting(title) {
  const wanted = key(title);
  return (await all()).find((r) => key(r.name) === wanted) || null;
}

async function list() {
  return (await all()).map((r) => ({
    name: r.name,
    fileName: `${r.name}.txt`,
    language: r.data.language,
    questionCount: Array.isArray(r.data.questions) ? r.data.questions.length : 0,
    background: r.data.background || null,
    createdAt: r.data.createdAt || null,
    modifiedAt: r.modified_at,
  }));
}

async function get(name) {
  const found = await findExisting(sanitizeName(name));
  if (!found) throw new HttpError(404, 'لم يتم العثور على الاختبار.', 'not_found');
  return found.data;
}

async function create(template) {
  if (await findExisting(template.title)) throw new HttpError(409, `يوجد اختبار باسم «${template.title}» بالفعل.`, 'exists');
  const now = new Date().toISOString();
  const saved = { ...template, createdAt: now, updatedAt: now };
  await db.insert('templates', [{ name: saved.title, data: saved }]);
  return saved;
}

async function save(name, template) {
  const old = await findExisting(sanitizeName(name));
  if (!old) throw new HttpError(404, 'لم يتم العثور على الاختبار.', 'not_found');
  const clash = await findExisting(template.title);
  if (clash && clash.name !== old.name) throw new HttpError(409, `يوجد اختبار باسم «${template.title}» بالفعل.`, 'exists');
  const saved = { ...template, createdAt: old.data.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
  if (old.name !== saved.title) await db.remove('templates', { name: `eq.${old.name}` });
  await db.upsert('templates', [{ name: saved.title, data: saved, modified_at: new Date().toISOString() }], { onConflict: 'name' });
  return saved;
}

async function remove(name) {
  const found = await findExisting(sanitizeName(name));
  if (!found) throw new HttpError(404, 'لم يتم العثور على الاختبار.', 'not_found');
  await db.remove('templates', { name: `eq.${found.name}` });
  return found.data;
}

async function duplicate(name) {
  const source = await get(name);
  const base = source.title.slice(0, 80);
  let title = `${base} (نسخة)`;
  for (let n = 2; await findExisting(title); n++) title = `${base} (نسخة ${n})`;
  return create({ ...source, title, createdAt: undefined, updatedAt: undefined });
}

// Pictures and videos of one quiz.
function picturesOf(template) {
  const out = new Set();
  if (!template) return out;
  if (template.background) out.add(template.background);
  for (const q of Array.isArray(template.questions) ? template.questions : []) {
    if (q && q.image) out.add(q.image);
    if (q && q.video) out.add(q.video);
    for (const a of Array.isArray(q && q.answers) ? q.answers : []) if (a && a.image) out.add(a.image);
  }
  return out;
}

async function backgroundsInUse() {
  const used = new Set();
  for (const r of await all()) for (const f of picturesOf(r.data)) used.add(f);
  return used;
}

module.exports = { list, get, create, save, remove, duplicate, picturesOf, backgroundsInUse, findExisting };
