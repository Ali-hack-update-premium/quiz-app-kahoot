const fs = require('fs');
const path = require('path');

// QUIZ_CONFIG_PATH lets the tests use a throwaway config instead of the real one.
const CONFIG_PATH = process.env.QUIZ_CONFIG_PATH || path.join(__dirname, '..', 'config.json');

// Accepts "https://abc.trycloudflare.com/" and returns "https://abc.trycloudflare.com". Empty means "no tunnel".
function normalizePublicBaseUrl(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new Error(`publicBaseUrl "${value}" is not a valid URL (example: https://quiz.example.com)`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('publicBaseUrl must start with http:// or https://');
  }
  return url.origin;
}

// Pure function (no file or process access) so it can be tested.
// The PUBLIC_BASE_URL environment variable wins over config.json, which suits quick tunnels whose address changes every time.
function normalizeConfig(cfg, env = process.env) {
  if (!cfg.adminPasswordHash || !cfg.cookieSecret) {
    throw new Error('config.json is incomplete. Run "npm run setup" again.');
  }
  return {
    port: Number(env.PORT) || cfg.port || 3000,
    publicHost: cfg.publicHost || null, // override for the LAN IP shown to players on the same network
    publicBaseUrl: normalizePublicBaseUrl(env.PUBLIC_BASE_URL || cfg.publicBaseUrl),
    adminLocalOnly: cfg.adminLocalOnly !== false, // admin pages and admin socket only from the local network
    tunnelName: cfg.tunnelName || null, // name of a Cloudflare named tunnel, used by "npm run public" (needs publicBaseUrl)
    cookieSecret: cfg.cookieSecret,
    adminPasswordHash: cfg.adminPasswordHash,
    sessionHours: cfg.sessionHours || 8,
    maxPlayers: Math.min(500, Math.max(1, Math.floor(Number(cfg.maxPlayers)) || 150)), // players per quiz
  };
}

function load() {
  if (!fs.existsSync(CONFIG_PATH)) {
    console.error('\nconfig.json not found. Run "npm run setup" to create it and choose the admin password.\n');
    process.exit(1);
  }
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
  } catch (err) {
    console.error(`\n${err.message}\n`);
    process.exit(1);
  }
}

module.exports = { CONFIG_PATH, config: load(), normalizeConfig, normalizePublicBaseUrl };
