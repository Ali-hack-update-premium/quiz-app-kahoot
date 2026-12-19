const { addError } = require('./storage/db');

function toRecord(err, source, extra) {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err));
  let details = null;
  if (extra !== undefined) {
    try {
      details = typeof extra === 'string' ? extra : JSON.stringify(extra, null, 2);
    } catch {
      details = String(extra);
    }
  }
  return { message: e.message || 'Unknown error', details, stack: e.stack || null, source };
}

// Never throws: a failing logger must not take the server down.
function logError(err, source = 'server', extra) {
  try {
    addError(toRecord(err, source, extra));
  } catch (loggingFailure) {
    console.error('[logger] could not write error log:', loggingFailure.message);
  }
  console.error(`[${source}]`, err && err.message ? err.message : err);
}

// Express error-handling middleware (register last).
function expressErrorHandler(err, req, res, next) {
  const status = err.status || 500;
  if (status >= 500) {
    logError(err, 'http', { method: req.method, url: req.originalUrl });
  }
  if (res.headersSent) return next(err);
  const body = { error: status >= 500 ? 'Internal server error' : err.message };
  if (status < 500 && err.details) body.details = err.details; // lists of validation problems for the admin to read
  if (status < 500 && err.code) body.code = err.code;
  res.status(status).json(body);
}

// Wraps a socket event handler so exceptions are logged instead of crashing.
function safeSocketHandler(eventName, handler) {
  return async (...args) => {
    try {
      await handler(...args);
    } catch (err) {
      logError(err, `socket:${eventName}`);
      const ack = args[args.length - 1];
      if (typeof ack === 'function') ack({ ok: false, error: 'Internal server error' });
    }
  };
}

function installProcessHandlers() {
  process.on('uncaughtException', (err) => logError(err, 'uncaughtException'));
  process.on('unhandledRejection', (reason) => logError(reason, 'unhandledRejection'));
}

module.exports = { logError, expressErrorHandler, safeSocketHandler, installProcessHandlers };
