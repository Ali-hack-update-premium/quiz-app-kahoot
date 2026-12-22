// The little part of Node's crypto that the shared game code uses, on top of Web Crypto.
function bytes(n) {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}
const b64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = (u8) => [...u8].map((x) => x.toString(16).padStart(2, '0')).join('');

function randomBytes(n) {
  const u8 = bytes(n);
  return { toString: (enc) => (enc === 'base64url' ? b64url(u8) : enc === 'base64' ? btoa(String.fromCharCode(...u8)) : hex(u8)) };
}
function randomInt(max) {
  return bytes(4).reduce((acc, x) => (acc * 256 + x) % 4294967296, 0) % max;
}
module.exports = { randomBytes, randomInt };
