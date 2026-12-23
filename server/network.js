const os = require('os');

// Headers a tunnel or reverse proxy adds to requests it forwards.
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'cf-ray', 'x-forwarded-host', 'x-forwarded-proto'];

function normalize(ip) {
  let a = String(ip || '').trim().toLowerCase();
  if (a.startsWith('::ffff:')) a = a.slice(7); // IPv4 written as IPv6
  const zone = a.indexOf('%');
  if (zone !== -1) a = a.slice(0, zone);
  return a;
}

function isLoopback(ip) {
  const a = normalize(ip);
  return a === '::1' || a.startsWith('127.');
}

// Loopback, home/office LAN ranges and link-local addresses.
function isPrivateIp(ip) {
  const a = normalize(ip);
  if (!a) return false;
  if (a === '::1') return true;
  if (a.includes(':')) return a.startsWith('fc') || a.startsWith('fd') || /^fe[89ab]/.test(a);
  const p = a.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [x, y] = p;
  return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
}

// The real client address. A tunnel on this machine (cloudflared, ngrok) connects from loopback and
// reports the visitor in X-Forwarded-For. We read that header from the right and skip loopback hops,
// so a visitor cannot fake an address by sending their own X-Forwarded-For.
// Connections that do not come from loopback are never trusted to set it.
function clientIp(req) {
  const remote = normalize(req.socket && req.socket.remoteAddress);
  if (!isLoopback(remote)) return remote || 'unknown';
  const chain = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map(normalize)
    .filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!isLoopback(chain[i])) return chain[i];
  }
  return remote;
}

// True when the request comes from this computer or the local network, not from the internet.
function isLocalRequest(req) {
  const ip = clientIp(req);
  if (!isPrivateIp(ip)) return false;
  // Fail closed: it came through a tunnel (proxy headers present) but we cannot tell who the visitor is.
  if (isLoopback(ip) && PROXY_HEADERS.some((h) => req.headers[h])) return false;
  return true;
}

// Express middleware: hides a route from the internet. Answers 404 so the page does not look like it exists.
function localOnly(enabled = true) {
  return (req, res, next) => {
    if (enabled && !isLocalRequest(req)) return res.status(404).type('text/plain').send('غير موجود');
    return next();
  };
}

function lanAddress(cfg) {
  if (cfg.publicHost) return cfg.publicHost;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) return i.address;
    }
  }
  return 'localhost';
}

// The address players use. The QR code will encode this: the tunnel address if one is set, otherwise the LAN address.
function buildPublicBaseUrl(cfg, lan) {
  return cfg.publicBaseUrl || `http://${lan}:${cfg.port}`;
}

module.exports = { isLoopback, isPrivateIp, clientIp, isLocalRequest, localOnly, lanAddress, buildPublicBaseUrl };
