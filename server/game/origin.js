// Browsers always send an Origin header with WebSocket connections. A page on another site must not be able to use a
// visitor's browser (and cookies) to talk to our sockets, so the Origin must name this server: the Host the request
// was sent to, or the public address of the tunnel. Clients without an Origin (scripts, tests) are allowed here because
// the admin socket still requires the admin cookie.
function isAllowedOrigin(req, extraBaseUrls = []) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let host;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const allowed = new Set();
  if (req.headers.host) allowed.add(String(req.headers.host).toLowerCase());
  for (const base of extraBaseUrls) {
    try {
      allowed.add(new URL(base).host.toLowerCase());
    } catch {
      /* ignore an unusable address */
    }
  }
  return allowed.has(host);
}
module.exports = { isAllowedOrigin };
