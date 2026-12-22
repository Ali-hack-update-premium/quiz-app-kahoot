// Cloudflare Worker entry. The settings block (keys, password, addresses) is added at the top by cloud/build.js.
const { handle } = require('./api');
module.exports = { fetch: (request) => handle(request) };
