#!/usr/bin/env node
// Load test with simulated players ("bots"). It plays a whole quiz against a running server:
// every bot joins, answers every question after a random short delay, reads the leaderboard and asks for its report.
// A sample of bots also downloads the PDF at the same time. At the end it prints how fast everything was.
//
//   npm run loadtest -- --password "your admin password"
//   npm run loadtest -- --url http://192.168.1.20:3000 --players 150 --questions 5 --password ...
//
// Options (or environment variables in capitals, e.g. ADMIN_PASSWORD):
//   --url        server address                      (default http://localhost:<port from config.json>)
//   --password   admin password                      (ADMIN_PASSWORD)
//   --players    number of bots                      (default 150, the app's default limit)
//   --questions  number of questions                 (default 3)
//   --time       seconds per question                (default 20)
//   --pdfs       bots that also download the PDF     (default 10)
//   --max-ms     the test fails if the 95th percentile of any step is slower than this (default 3000)
//
// The bots use a temporary quiz named "Load test ...", which is deleted again at the end.
const path = require('path');

function parseArgs(argv, env = process.env) {
  const opts = { players: 150, questions: 3, time: 20, pdfs: 10, maxMs: 3000, url: env.QUIZ_URL || null, password: env.ADMIN_PASSWORD || null };
  const map = { '--url': 'url', '--password': 'password', '--players': 'players', '--questions': 'questions', '--time': 'time', '--pdfs': 'pdfs', '--max-ms': 'maxMs' };
  for (let i = 0; i < argv.length; i++) {
    const key = map[argv[i]];
    if (!key) throw new Error(`Unknown option ${argv[i]}`);
    const value = argv[++i];
    if (value === undefined) throw new Error(`${argv[i - 1]} needs a value`);
    opts[key] = ['url', 'password'].includes(key) ? value : Number(value);
    if (!['url', 'password'].includes(key) && !Number.isFinite(opts[key])) throw new Error(`${argv[i - 1]} must be a number`);
  }
  opts.players = Math.max(1, Math.min(500, Math.round(opts.players)));
  opts.questions = Math.max(1, Math.min(50, Math.round(opts.questions)));
  opts.time = Math.max(5, Math.min(300, Math.round(opts.time)));
  opts.pdfs = Math.max(0, Math.min(opts.players, Math.round(opts.pdfs)));
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
function summarize(values) {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, p50: percentile(s, 50), p95: percentile(s, 95), max: s[s.length - 1] || 0 };
}

async function run(options, log = console.log) {
  const { io } = require('socket.io-client');
  const opts = { ...parseArgs([]), ...options };
  const base = opts.url.replace(/\/+$/, '');
  const timings = { join: [], answer: [], phase: [], report: [], pdf: [] };
  const problems = [];
  const bad = (text) => {
    if (problems.length < 20) problems.push(text);
  };

  // ---- admin side (HTTP)
  const loginRes = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: opts.password }) });
  if (loginRes.status !== 200) throw new Error(`Admin login failed (${loginRes.status}). Check the password and that the test runs on the same computer as the server.`);
  const cookie = loginRes.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const api = async (method, url, body) => {
    const res = await fetch(`${base}${url}`, { method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${data.error || ''}`);
    return data;
  };

  const title = `Load test ${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}`;
  const questions = Array.from({ length: opts.questions }, (_, i) => ({
    type: 'mcq',
    text: `<p>Load test question ${i + 1}</p>`,
    answers: ['A', 'B', 'C', 'D'].map((t, k) => ({ id: `a${k + 1}`, text: t, correct: k === i % 4 })),
    timeLimitSec: opts.time,
    weight: 10,
  }));
  await api('POST', '/api/admin/templates', { title, language: 'en', background: null, questions });
  let code = null;
  const sockets = [];
  try {
    code = (await api('POST', '/api/admin/sessions', { quiz: title })).code;
    log(`Session ${code}: ${opts.players} bots, ${opts.questions} questions`);

    // ---- bots join
    const bots = [];
    const t0 = Date.now();
    await Promise.all(
      Array.from({ length: opts.players }, async (_, i) => {
        await sleep(Math.random() * 1500); // phones do not all connect in the same millisecond
        const socket = io(`${base}/play`, { transports: ['websocket'], reconnection: false, forceNew: true });
        sockets.push(socket);
        const bot = { i, socket, state: null, waiters: [] };
        socket.on('state', (s) => {
          bot.state = s;
          bot.waiters = bot.waiters.filter((w) => !(w.test(s) && (w.resolve(s), true)));
        });
        await new Promise((resolve, reject) => {
          socket.once('connect', resolve);
          socket.once('connect_error', reject);
        });
        const started = Date.now();
        const res = await new Promise((resolve) => socket.emit('join', { code, name: `Bot ${String(i + 1).padStart(3, '0')}` }, resolve));
        if (!res || !res.ok) return bad(`bot ${i} could not join: ${res && res.error}`);
        timings.join.push(Date.now() - started);
        bot.token = res.token;
        bot.state = res.state;
        bots.push(bot);
      })
    );
    log(`  joined: ${bots.length}/${opts.players} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (!bots.length) throw new Error('No bot could join.');
    const waitFor = (bot, test, ms = 20000) =>
      new Promise((resolve, reject) => {
        if (bot.state && test(bot.state)) return resolve(bot.state);
        const timer = setTimeout(() => reject(new Error(`bot ${bot.i} waited too long`)), ms);
        bot.waiters.push({ test, resolve: (s) => (clearTimeout(timer), resolve(s)) });
      });
    // time from the admin's click until every bot has the new state
    const everyone = async (label, test, action) => {
      const started = Date.now();
      const done = Promise.all(bots.map((b) => waitFor(b, test).then(() => Date.now() - started).catch((e) => (bad(`${label}: ${e.message}`), null))));
      await action();
      for (const ms of (await done).filter((x) => x !== null)) timings.phase.push(ms);
    };

    await everyone('start', (s) => s.phase === 'intro' || s.phase === 'answering', () => api('POST', `/api/admin/sessions/${code}/start`));
    for (let q = 0; q < opts.questions; q++) {
      await Promise.all(bots.map((b) => waitFor(b, (s) => s.phase === 'answering' && s.question && s.question.index === q).catch((e) => bad(`question ${q + 1}: ${e.message}`))));
      // everybody answers within two seconds
      await Promise.all(
        bots.map(async (b) => {
          await sleep(Math.random() * 2000);
          const started = Date.now();
          const pick = Math.random() < 0.5 ? `a${(q % 4) + 1}` : `a${Math.floor(Math.random() * 4) + 1}`;
          const res = await new Promise((resolve) => b.socket.emit('answer', { answerIds: [pick] }, resolve));
          if (res && res.ok) timings.answer.push(Date.now() - started);
          else bad(`bot ${b.i} answer refused: ${res && res.error}`);
        })
      );
      // when all connected bots have answered, the server shows the answers by itself
      const revealStarted = Date.now();
      await Promise.all(bots.map((b) => waitFor(b, (s) => s.phase === 'reveal' && s.question.index === q, 15000).then(() => timings.phase.push(Date.now() - revealStarted)).catch((e) => bad(`reveal ${q + 1}: ${e.message}`))));
      const last = q === opts.questions - 1;
      await everyone(last ? 'finish' : `question ${q + 2}`, last ? (s) => s.phase === 'finished' : (s) => (s.phase === 'intro' || s.phase === 'answering') && s.question && s.question.index === q + 1, () => api('POST', `/api/admin/sessions/${code}/next`));
    }

    // ---- reports and PDFs
    await Promise.all(
      bots.map(async (b) => {
        const started = Date.now();
        const res = await new Promise((resolve) => b.socket.emit('report', {}, resolve));
        if (!res || !res.ok) return bad(`bot ${b.i} has no report: ${res && res.error}`);
        timings.report.push(Date.now() - started);
        b.report = res;
      })
    );
    await Promise.all(
      bots.slice(0, opts.pdfs).map(async (b) => {
        if (!b.report) return;
        const started = Date.now();
        const res = await fetch(`${base}/api/report/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report: b.report.report, sig: b.report.sig }) });
        const buf = Buffer.from(await res.arrayBuffer());
        if (res.status !== 200 || buf.subarray(0, 5).toString() !== '%PDF-') return bad(`bot ${b.i} PDF failed (${res.status})`);
        timings.pdf.push(Date.now() - started);
      })
    );
    const finals = bots.map((b) => b.state);
    if (finals.some((s) => s.phase !== 'finished')) bad('some bots did not reach the end');
    if (bots[0].state.leaderboard.total !== bots.length) bad(`the leaderboard counts ${bots[0].state.leaderboard.total} players, expected ${bots.length}`);
  } finally {
    sockets.forEach((s) => s.close());
    if (code) await api('DELETE', `/api/admin/sessions/${code}`).catch(() => {});
    await api('DELETE', `/api/admin/templates/${encodeURIComponent(title)}`).catch(() => {});
  }

  const rows = [
    ['join (one bot, until the lobby appears)', 'join'],
    ['send an answer (until the server confirms)', 'answer'],
    ['change of phase reaches a bot (admin click -> screen update)', 'phase'],
    ['fetch the report', 'report'],
    ['build a PDF (all at once)', 'pdf'],
  ];
  const summary = {};
  log('');
  log('step'.padEnd(64) + 'n'.padStart(5) + 'median'.padStart(9) + 'p95'.padStart(9) + 'max'.padStart(9));
  for (const [label, key] of rows) {
    const s = (summary[key] = summarize(timings[key]));
    log(label.padEnd(64) + String(s.n).padStart(5) + `${s.p50} ms`.padStart(9) + `${s.p95} ms`.padStart(9) + `${s.max} ms`.padStart(9));
    if (s.n && s.p95 > opts.maxMs) bad(`"${label}" is too slow: 95% of the bots waited up to ${s.p95} ms (limit ${opts.maxMs} ms)`);
  }
  log('');
  if (problems.length) {
    log(`FAILED, ${problems.length} problem(s):`);
    problems.forEach((p) => log(`  - ${p}`));
  } else log('OK: every bot played the whole quiz and all steps were fast enough.');
  return { ok: problems.length === 0, problems, summary };
}

module.exports = { run, parseArgs, percentile, summarize };

if (require.main === module) {
  (async () => {
    const opts = parseArgs(process.argv.slice(2));
    if (!opts.url) opts.url = `http://localhost:${require(path.join(__dirname, '..', 'server', 'config')).config.port}`;
    if (!opts.password) {
      console.error('Give the admin password with --password "..." or the ADMIN_PASSWORD environment variable.');
      process.exit(2);
    }
    const result = await run(opts);
    process.exit(result.ok ? 0 : 1);
  })().catch((err) => {
    console.error(`Load test could not run: ${err.message}`);
    process.exit(2);
  });
}
