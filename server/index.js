const path = require('path');
const os = require('os');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { config } = require('./config');
const { router: authRouter, requireAdmin, isAdminCookieHeader, cookieMiddleware } = require('./auth');
const { expressErrorHandler, installProcessHandlers, logError } = require('./logger');

installProcessHandlers();

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.disable('x-powered-by');
app.use(cookieMiddleware);

// --- Public: logo, default background and shared assets (players need these)
app.use('/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/shared', express.static(path.join(__dirname, '..', 'public', 'shared')));
app.use('/backgrounds', express.static(path.join(__dirname, '..', 'data', 'backgrounds')));

// --- Admin auth API
app.use('/api/admin', authRouter);

// --- Admin pages: only the login page is public
const adminStatic = express.static(path.join(__dirname, '..', 'public', 'admin'));
app.use('/admin', (req, res, next) => {
  if (req.path === '/login.html') return adminStatic(req, res, next);
  return requireAdmin(req, res, () => adminStatic(req, res, next));
});

// --- Player and preview pages (later milestones)
app.use('/play', express.static(path.join(__dirname, '..', 'public', 'play')));
app.use('/preview', requireAdmin, express.static(path.join(__dirname, '..', 'public', 'preview')));

app.get('/', (req, res) => res.redirect('/admin/'));

// Client-side error reports (players and admin pages) go to the same error log.
app.post('/api/client-error', express.json({ limit: '10kb' }), (req, res) => {
  const { message, stack, details } = req.body || {};
  if (message) logError(Object.assign(new Error(String(message).slice(0, 500)), { stack: String(stack || '').slice(0, 4000) }), 'client', details);
  res.json({ ok: true });
});

app.use(expressErrorHandler);

// --- Socket.IO: admin namespace requires the admin cookie
io.of('/admin').use((socket, next) => {
  if (isAdminCookieHeader(socket.handshake.headers.cookie)) return next();
  return next(new Error('Not authorized'));
});

function lanAddress() {
  if (config.publicHost) return config.publicHost;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) return i.address;
    }
  }
  return 'localhost';
}

if (require.main === module) {
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`Quiz app running.`);
    console.log(`  Admin:   http://localhost:${config.port}/admin/`);
    console.log(`  Network: http://${lanAddress()}:${config.port}  (players join via this address)`);
  });
}

module.exports = { app, server, io, lanAddress };
