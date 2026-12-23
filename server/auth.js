const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const { config } = require('./config');
const { verifyPassword } = require('./password');
const { clientIp } = require('./network');

const COOKIE = 'admin_session';
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

const sessions = new Map(); // token -> expiry timestamp
const attempts = new Map(); // ip -> { count, lockedUntil }

// Behind a tunnel every request arrives from this computer, so the lockout must track the real visitor.
const ipOf = clientIp;

function isLocked(ip) {
  const a = attempts.get(ip);
  return a && a.lockedUntil && a.lockedUntil > Date.now() ? Math.ceil((a.lockedUntil - Date.now()) / 1000) : 0;
}

function recordFail(ip) {
  const a = attempts.get(ip) || { count: 0, lockedUntil: 0 };
  a.count += 1;
  if (a.count >= MAX_FAILS) {
    a.count = 0;
    a.lockedUntil = Date.now() + LOCK_MS;
  }
  attempts.set(ip, a);
}

function isValidToken(token) {
  const exp = token && sessions.get(token);
  if (!exp) return false;
  if (exp < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

// Used by Express routes.
function requireAdmin(req, res, next) {
  if (isValidToken(req.signedCookies && req.signedCookies[COOKIE])) return next();
  if (req.accepts(['html', 'json']) === 'html' && req.method === 'GET') return res.redirect('/admin/login.html');
  return res.status(401).json({ error: 'غير مصرَّح' });
}

// Used by Socket.IO handshakes: pass the raw Cookie header.
function isAdminCookieHeader(header = '') {
  const pair = header.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${COOKIE}=`));
  if (!pair) return false;
  const raw = decodeURIComponent(pair.slice(COOKIE.length + 1));
  const token = cookieParser.signedCookie(raw, config.cookieSecret);
  return token !== false && isValidToken(token);
}

const router = express.Router();

router.post('/login', express.json(), async (req, res) => {
  const ip = ipOf(req);
  const wait = isLocked(ip);
  if (wait) return res.status(429).json({ error: `محاولات كثيرة. حاول مرة أخرى بعد ${Math.ceil(wait / 60)} دقيقة.` });

  const ok = verifyPassword(req.body && req.body.password, config.adminPasswordHash);
  if (!ok) {
    recordFail(ip);
    await new Promise((r) => setTimeout(r, 400)); // slow down guessing
    return res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
  }
  attempts.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  const maxAge = config.sessionHours * 3600 * 1000;
  sessions.set(token, Date.now() + maxAge);
  res.cookie(COOKIE, token, { httpOnly: true, signed: true, sameSite: 'strict', secure: req.secure, maxAge });
  res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  const token = req.signedCookies && req.signedCookies[COOKIE];
  if (token) sessions.delete(token);
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

router.get('/me', requireAdmin, (req, res) => res.json({ admin: true }));

module.exports = { router, requireAdmin, isAdminCookieHeader, cookieMiddleware: cookieParser(config.cookieSecret) };
