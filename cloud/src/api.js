// All the web addresses of the Worker. Same paths and same answers as the Node server, plus /api/rt/* for the phones
// (which cannot keep a socket open to a Worker without Durable Objects, so they ask for news every second or two).
const QRCode = require('qrcode');
const db = require('./supabase');
const game = require('./game');
const templates = require('./templates');
const files = require('./files');
const auth = require('./auth');
const { settings, HttpError, json, CORS, readJson, isPlainObject } = require('./util');
const { assertValidTemplate } = require('../../server/quiz/validate');
const { toPlayerQuiz } = require('../../server/quiz/playerView');
const { cleanName } = require('../../server/game/session');

const joinUrlOf = (code) => `${String(settings().PAGES_URL).replace(/\/+$/, '')}/play/?s=${encodeURIComponent(code)}`;
const eq = (v) => `eq.${v}`;

function limitAnswer(answer) {
  if (typeof answer === 'string') return answer.slice(0, 1000);
  if (Array.isArray(answer)) return answer.slice(0, 20).map((x) => (typeof x === 'string' ? x.slice(0, 1000) : x));
  if (isPlainObject(answer)) return Object.fromEntries(Object.entries(answer).slice(0, 20).map(([k, v]) => [k.slice(0, 60), typeof v === 'string' ? v.slice(0, 60) : v]));
  return answer;
}
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : '');
const paging = (url) => ({
  limit: Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 50)),
  offset: Math.max(0, parseInt(url.searchParams.get('offset'), 10) || 0),
  q: url.searchParams.get('q') || '',
});

async function validate(body) {
  const have = await files.exists();
  return assertValidTemplate(body, { backgroundExists: (f) => have.has(f) });
}

// ---------- pictures (public)

async function serveFile(request, name) {
  if (!files.FILE_RE.test(name)) throw new HttpError(404, 'غير موجود');
  const res = await db.storageGet(name, request.headers.get('Range'));
  if (!res.ok && res.status !== 206) throw new HttpError(404, 'غير موجود');
  const headers = new Headers(CORS);
  for (const h of ['Content-Type', 'Content-Length', 'Content-Range']) if (res.headers.get(h)) headers.set(h, res.headers.get(h));
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return new Response(res.body, { status: res.status, headers });
}

// ---------- the router

async function route(request, url) {
  const { method } = request;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  let m;

  if (path === '/healthz') return json({ ok: true, time: Date.now() });
  if (path === '/' ) return json({ ok: true, service: 'quiz-worker' });
  if ((m = path.match(/^\/backgrounds\/([^/]+)$/)) && method === 'GET') return serveFile(request, decodeURIComponent(m[1]));

  // --- public
  if (path === '/api/admin/login' && method === 'POST') {
    const body = await readJson(request);
    if (!(await auth.checkPassword(body.password))) throw new HttpError(401, 'كلمة المرور غير صحيحة');
    return json({ ok: true, token: await auth.issueToken() });
  }
  if (path === '/api/admin/logout' && method === 'POST') return json({ ok: true });
  // The QR code only holds the public join link, and an <img> tag cannot send the admin token.
  if ((m = path.match(/^\/api\/admin\/sessions\/([^/]+)\/qr\.svg$/)) && method === 'GET') {
    const svg = await QRCode.toString(joinUrlOf(m[1].toUpperCase()), { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', ...CORS } });
  }

  if ((m = path.match(/^\/api\/session\/([^/]+)$/)) && method === 'GET') {
    try {
      return json(await game.publicInfo(m[1].toUpperCase()));
    } catch (err) {
      if (err.code === 'no_session') throw new HttpError(404, 'لم يتم العثور على هذا الاختبار. تحقق من الرابط أو امسح رمز QR مرة أخرى.', 'no_session');
      throw err;
    }
  }

  if (path === '/api/feedback' && method === 'POST') {
    const body = await readJson(request, 8000);
    const name = cleanName(body.name);
    const message = typeof body.message === 'string' ? body.message.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
    const sessionName = typeof body.sessionName === 'string' ? body.sessionName : '';
    if (!name) throw new HttpError(400, 'الاسم مطلوب.', 'invalid_name');
    if (!message || Array.from(message).length > 1000) throw new HttpError(400, 'اكتب رسالة من 1000 حرف كحد أقصى.', 'invalid_message');
    if (!(await game.knowsSession(sessionName))) throw new HttpError(404, 'لم يتم العثور على هذا الاختبار.', 'no_session');
    await db.insert('feedback', [{ player_name: name, session_name: sessionName, message }]);
    return json({ ok: true }, 201);
  }
  if (path === '/api/client-error' && method === 'POST') {
    const body = await readJson(request, 10000);
    await game.logError(new Error(str(body.message, 500) || 'خطأ من العميل'), 'client', { url: str(body.url, 300), stack: str(body.stack, 2000) });
    return json({ ok: true });
  }

  if (path.startsWith('/api/rt/play/')) return playerRoutes(request, url, path, method);

  // --- admin
  if (path.startsWith('/api/admin/') || path === '/api/admin') {
    await auth.requireAdmin(request);
    return adminRoutes(request, url, path, method);
  }
  throw new HttpError(404, 'غير موجود');
}

// ---------- players

async function playerRoutes(request, url, path, method) {
  const action = path.slice('/api/rt/play/'.length);
  const asError = (err) => json({ ok: false, error: err.code || 'server_error', message: err.message }, 200);
  try {
    if (action === 'poll' && method === 'GET') {
      const out = await game.pollPlayer(str(url.searchParams.get('code'), 20).toUpperCase(), str(url.searchParams.get('token'), 100), url.searchParams.get('rev') || '', true);
      return json({ ok: true, ...out });
    }
    if (method !== 'POST') throw new HttpError(404, 'غير موجود');
    const body = await readJson(request, 20000);
    const code = str(body.code, 20).toUpperCase();
    const token = str(body.token, 100);
    if (action === 'join') return json({ ok: true, ...(await game.join(code, { name: body.name, avatar: body.avatar })) });
    if (action === 'resume') return json({ ok: true, ...(await game.resume(code, token)) });
    if (action === 'answer') {
      const answer = body.answer !== undefined ? body.answer : body.answerIds;
      return json({ ok: true, ...(await game.answer(code, token, limitAnswer(answer))) });
    }
    if (action === 'avatar') return json({ ok: true, ...(await game.setAvatar(code, token, isPlainObject(body) ? body.avatar : null)) });
    if (action === 'leave') {
      await game.leave(code, token);
      return json({ ok: true });
    }
    if (action === 'report') return json({ ok: true, report: await game.report(code, token) });
  } catch (err) {
    if (err instanceof game.SessionError) return asError(err);
    if (err instanceof HttpError && err.code === 'no_session') return json({ ok: false, error: 'no_session', message: 'لم يتم العثور على هذا الاختبار.' });
    throw err;
  }
  throw new HttpError(404, 'غير موجود');
}

// ---------- admin

async function adminRoutes(request, url, path, method) {
  const rest = path.replace(/^\/api\/admin/, '');
  let m;

  if (rest === '/me') return json({ admin: true });

  // quizzes
  if (rest === '/templates') {
    if (method === 'GET') return json({ quizzes: await templates.list() });
    if (method === 'POST') return json(await templates.create(await validate(await readJson(request))), 201);
  }
  if ((m = rest.match(/^\/templates\/([^/]+)\/duplicate$/)) && method === 'POST') return json(await templates.duplicate(decodeURIComponent(m[1])), 201);
  if ((m = rest.match(/^\/templates\/([^/]+)\/player-view$/)) && method === 'GET') return json(toPlayerQuiz(await templates.get(decodeURIComponent(m[1])), { includeCorrect: true, seed: 'preview' }));
  if ((m = rest.match(/^\/templates\/([^/]+)$/))) {
    const name = decodeURIComponent(m[1]);
    if (method === 'GET') return json(await templates.get(name));
    if (method === 'PUT') {
      const before = templates.picturesOf(await templates.get(name).catch(() => null));
      const saved = await templates.save(name, await validate(await readJson(request)));
      const after = templates.picturesOf(saved);
      await files.removeUnused([...before].filter((f) => !after.has(f)));
      return json(saved);
    }
    if (method === 'DELETE') {
      const removed = await templates.remove(name);
      await files.removeUnused(templates.picturesOf(removed));
      return json({ ok: true });
    }
  }

  // pictures and videos
  if (rest === '/backgrounds' && method === 'POST') return json({ file: await files.upload(request, 'image') }, 201);
  if (rest === '/videos' && method === 'POST') return json({ file: await files.upload(request, 'video') }, 201);

  // live sessions
  if (rest === '/sessions') {
    if (method === 'GET') return json({ sessions: await game.listSessions(joinUrlOf) });
    if (method === 'POST') {
      const body = await readJson(request, 10000);
      if (typeof body.quiz !== 'string' || !body.quiz.trim()) throw new HttpError(400, 'اختر اختبارًا.');
      const row = await game.createSession(body.quiz);
      return json(await game.adminView(row.code, joinUrlOf), 201);
    }
  }
  if (rest === '/sessions/history' && method === 'GET') {
    const { limit, offset } = paging(url);
    return json({ sessions: await game.history(limit, offset) });
  }
  if ((m = rest.match(/^\/sessions\/history\/([^/]+)$/)) && method === 'GET') return json(await game.readResult(decodeURIComponent(m[1])));
  if ((m = rest.match(/^\/sessions\/([^/]+)\/(start|next|previous|end)$/)) && method === 'POST') return json(await game.adminAction(m[1], m[2], joinUrlOf));
  if ((m = rest.match(/^\/sessions\/([^/]+)$/))) {
    if (method === 'GET') return json(await game.adminView(m[1], joinUrlOf));
    if (method === 'DELETE') return json(await game.closeSession(m[1]));
  }

  // logs
  if (rest === '/logs/errors' && method === 'GET') return json(await logPage('error_log', paging(url), ['message', 'source', 'details'], (r) => ({ id: r.id, createdAt: r.created_at, source: r.source, message: r.message, details: r.details, stack: r.stack }), 'errors'));
  if (rest === '/logs/feedback' && method === 'GET') return json(await logPage('feedback', paging(url), ['message', 'player_name', 'session_name'], (r) => ({ id: r.id, createdAt: r.created_at, playerName: r.player_name, sessionName: r.session_name, message: r.message }), 'feedback'));

  throw new HttpError(404, 'غير موجود');
}

async function logPage(table, { limit, offset, q }, searchCols, shape, key) {
  const params = { order: 'id.desc', limit, offset };
  const clean = q.replace(/[(),*%]/g, ' ').trim();
  if (clean) params.or = `(${searchCols.map((c) => `${c}.ilike.*${clean}*`).join(',')})`;
  const countParams = clean ? { or: params.or } : {};
  const [rows, total] = await Promise.all([db.select(table, params), db.count(table, countParams)]);
  return { total, [key]: rows.map(shape) };
}

let assetBaseSet = false;
async function handle(request) {
  if (!assetBaseSet) {
    require('../../server/quiz/playerView').setAssetBase(String(settings().WORKER_URL || '').replace(/\/+$/, '')); // pictures are loaded from the Worker, the page lives elsewhere
    assetBaseSet = true;
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    return await route(request, new URL(request.url));
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status);
    if (err && Number.isInteger(err.status) && err.status >= 400 && err.status < 500 && !err.pg) return json({ error: err.message, code: err.code, details: err.details }, err.status);
    if (err instanceof game.SessionError) return json({ error: err.message, code: err.code }, 400);
    await game.logError(err, 'worker', request.method + ' ' + new URL(request.url).pathname);
    return json({ error: 'خطأ في الخادم: ' + String((err && err.message) || err).slice(0, 400), code: 'server_error' }, 500);
  }
}

module.exports = { handle };
