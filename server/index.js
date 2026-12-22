const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { config } = require('./config');
const { router: authRouter, requireAdmin, isAdminCookieHeader, cookieMiddleware } = require('./auth');
const { expressErrorHandler, installProcessHandlers, logError } = require('./logger');
const { localOnly, isLocalRequest, lanAddress, buildPublicBaseUrl } = require('./network');
const { createBrandingStore } = require('./branding');
const templatesRouter = require('./routes/templates');
const backgroundsRouter = require('./routes/backgrounds');
const videosRouter = require('./routes/videos');
const { pruneOrphans } = require('./quiz/backgrounds');
const { SessionManager } = require('./game/manager');
const { attachSockets } = require('./game/sockets');
const { isAllowedOrigin } = require('./game/origin');
const { createSessionsRouter } = require('./routes/sessions');
const { createPlayRouter } = require('./routes/play');
const { createLogsRouter } = require('./routes/logs');
const { createReportRouter } = require('./routes/report');
const { createFeedbackRouter } = require('./routes/feedback');
const files = require('./storage/files');

installProcessHandlers();

const manager = new SessionManager({ maxPlayers: config.maxPlayers });
const publicBaseUrl = () => buildPublicBaseUrl(config, lanAddress(config));
const app = express();
const server = http.createServer(app);
// Only pages served by this server (or the public tunnel address) may open sockets; messages stay small.
const io = new Server(server, {
  maxHttpBufferSize: 20_000,
  allowRequest: (req, callback) => callback(null, isAllowedOrigin(req, [buildPublicBaseUrl(config, lanAddress(config))])),
});

app.disable('x-powered-by');
// Browsers must trust the declared type of uploaded files (backgrounds) and never guess a script type.
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
// A tunnel (cloudflared, ngrok) runs on this machine and connects from loopback. Trust only that hop,
// so req.secure follows X-Forwarded-Proto but visitors cannot fake their address.
app.set('trust proxy', 'loopback');

// Admin pages, the admin API and the admin socket are hidden from the internet unless adminLocalOnly is false.
const adminGate = localOnly(config.adminLocalOnly);
app.use(cookieMiddleware);

// --- Public: logo, default background and shared assets (players need these)
app.use('/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/shared', express.static(path.join(__dirname, '..', 'public', 'shared')));
// Fonts come from this server, so players never need the internet for them.
app.use('/fonts', express.static(path.join(__dirname, '..', 'node_modules', '@fontsource'), { maxAge: '7d' }));
app.use('/backgrounds', express.static(files.DIRS.backgrounds)); // follows the configured data folder

// --- Theme and branding: one file (branding.json) drives every page. Public, because players need it too.
const branding = createBrandingStore(undefined, (msg) => logError(new Error(msg), 'branding'));
app.locals.branding = branding; // the quiz-with-answers PDF uses the logo and name
app.get('/theme.css', (req, res) => {
  const b = branding.get();
  res.set('Cache-Control', 'no-cache'); // always revalidate, so edits to branding.json show after a refresh
  res.set('ETag', `"${b.etag}"`);
  res.type('text/css').send(b.css);
});
// Browsers ask for /favicon.ico on their own. Send them to the branded icon, or answer quietly when there is none.
app.get('/favicon.ico', (req, res) => {
  const icon = branding.get().publicData.favicon;
  if (icon) return res.redirect(302, icon);
  res.status(204).end();
});

app.get('/api/branding', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(branding.get().publicData);
});

// --- Admin auth API
app.use('/api/admin', adminGate, authRouter);

// --- Quiz designer API
app.use('/api/admin/templates', adminGate, requireAdmin, templatesRouter);
app.use('/api/admin/sessions', adminGate, requireAdmin, createSessionsRouter({ manager, getPublicBaseUrl: publicBaseUrl }));
app.use('/api/session', createPlayRouter({ manager }));
app.use('/api/feedback', createFeedbackRouter({ manager }));
app.use('/api/report', createReportRouter({ branding, logError }));
app.use('/api/admin/logs', adminGate, requireAdmin, createLogsRouter());
app.use('/api/admin/backgrounds', adminGate, requireAdmin, backgroundsRouter);
app.use('/api/admin/videos', adminGate, requireAdmin, videosRouter);

// --- Rich text editor library, served from this machine so the designer works without internet
app.use('/admin/vendor/quill', adminGate, requireAdmin, express.static(path.join(__dirname, '..', 'node_modules', 'quill', 'dist')));

// --- Admin pages: only the login page is public (and only on the local network)
const adminStatic = express.static(path.join(__dirname, '..', 'public', 'admin'));
app.use('/admin', adminGate, (req, res, next) => {
  if (req.path === '/login.html') return adminStatic(req, res, next);
  return requireAdmin(req, res, () => adminStatic(req, res, next));
});

// --- Player and preview pages (later milestones)
app.use('/play', express.static(path.join(__dirname, '..', 'public', 'play')));
app.use('/preview', adminGate, requireAdmin, express.static(path.join(__dirname, '..', 'public', 'preview')));

app.get('/', (req, res) => res.redirect('/admin/'));
// Tiny public check used by "npm run public" to see that the tunnel address works from outside.
app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

// Client-side error reports (players and admin pages) go to the same error log.
app.post('/api/client-error', express.json({ limit: '10kb' }), (req, res) => {
  const { message, stack, details } = req.body || {};
  if (message) logError(Object.assign(new Error(String(message).slice(0, 500)), { stack: String(stack || '').slice(0, 4000) }), 'client', details);
  res.json({ ok: true });
});

app.use(expressErrorHandler);

// --- Socket.IO: admin namespace requires the admin cookie
io.of('/admin').use((socket, next) => {
  if (config.adminLocalOnly && !isLocalRequest(socket.request)) return next(new Error('Not authorized'));
  if (isAdminCookieHeader(socket.handshake.headers.cookie)) return next();
  return next(new Error('Not authorized'));
});

attachSockets({ io, manager, joinLimit: Number(process.env.QUIZ_JOIN_LIMIT) || 300 }); // 150 players on one venue Wi-Fi share one address

if (require.main === module) {
  manager.startSweeper();
  try {
    pruneOrphans(); // remove background images that were uploaded but never used in a quiz
  } catch (err) {
    logError(err, 'startup');
  }
  server.listen(config.port, '0.0.0.0', () => {
    const lan = lanAddress(config);
    if (!fs.existsSync(path.join(__dirname, '..', 'node_modules', 'quill', 'dist', 'quill.js'))) {
      console.log('WARNING: the text editor package is missing. Run "npm install", then restart (the Quiz Designer needs it).');
    }
    console.log('Quiz app running.');
    console.log(`  Admin:   http://localhost:${config.port}/admin/`);
    console.log(`  Network: http://${lan}:${config.port}  (players on the same network)`);
    if (config.publicBaseUrl) {
      console.log(`  Public:  ${config.publicBaseUrl}  (players anywhere, via your tunnel; the QR code will use this)`);
      console.log(
        config.adminLocalOnly
          ? '  Admin pages are only reachable from this computer or your local network.'
          : '  WARNING: adminLocalOnly is off, so the admin login is reachable from the internet.'
      );
    } else {
      console.log('  Public:  not set. To open the quiz to the internet, start a tunnel and set PUBLIC_BASE_URL (see README).');
    }
  });
}

module.exports = { app, server, io, branding, manager, publicBaseUrl };
