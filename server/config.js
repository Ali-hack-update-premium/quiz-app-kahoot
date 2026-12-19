const fs = require('fs');
const path = require('path');

// QUIZ_CONFIG_PATH lets the tests use a throwaway config instead of the real one.
const CONFIG_PATH = process.env.QUIZ_CONFIG_PATH || path.join(__dirname, '..', 'config.json');

function load() {
  if (!fs.existsSync(CONFIG_PATH)) {
    console.error('\nconfig.json not found. Run "npm run setup" to create it and choose the admin password.\n');
    process.exit(1);
  }
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  if (!cfg.adminPasswordHash || !cfg.cookieSecret) {
    console.error('\nconfig.json is incomplete. Run "npm run setup" again.\n');
    process.exit(1);
  }
  return {
    port: Number(process.env.PORT) || cfg.port || 3000,
    publicHost: cfg.publicHost || null, // override for the LAN IP used in the QR code
    cookieSecret: cfg.cookieSecret,
    adminPasswordHash: cfg.adminPasswordHash,
    sessionHours: cfg.sessionHours || 8,
  };
}

module.exports = { CONFIG_PATH, config: load() };
