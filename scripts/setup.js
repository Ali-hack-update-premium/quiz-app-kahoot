// Creates config.json with a hashed admin password and a random cookie secret.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { hashPassword } = require('../server/password');

const CONFIG_PATH = path.join(__dirname, '..', 'config.json');

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const origWrite = rl._writeToOutput;
    rl.question(question, (answer) => {
      rl._writeToOutput = origWrite;
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    rl._writeToOutput = (s) => {
      if (s.includes(question)) origWrite.call(rl, s);
    };
  });
}

(async () => {
  const existing = fs.existsSync(CONFIG_PATH) ? JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) : {};
  const password = process.env.ADMIN_PASSWORD || (await askHidden('Choose an admin password (min 8 chars): '));
  if (password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exit(1);
  }
  if (!process.env.ADMIN_PASSWORD) {
    const again = await askHidden('Repeat the password: ');
    if (again !== password) {
      console.error('Passwords do not match.');
      process.exit(1);
    }
  }
  const config = {
    port: existing.port || 3000,
    publicHost: existing.publicHost || null,
    publicBaseUrl: existing.publicBaseUrl || null,
    adminLocalOnly: existing.adminLocalOnly !== false,
    tunnelName: existing.tunnelName || null,
    cookieSecret: crypto.randomBytes(32).toString('hex'),
    adminPasswordHash: hashPassword(password),
    sessionHours: existing.sessionHours || 8,
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  console.log(`Saved ${CONFIG_PATH}`);
})();
