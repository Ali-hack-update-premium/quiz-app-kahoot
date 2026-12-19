// Test helper: require this FIRST in every test file.
// It points the app at a throwaway data folder and config so tests never touch real data.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-test-'));
const TEST_PASSWORD = 'correct-horse-battery';

process.env.QUIZ_JOIN_LIMIT ??= '100000'; // most tests join many players quickly; the rate limit has its own test file
process.env.QUIZ_DATA_DIR = path.join(root, 'data');
process.env.QUIZ_CONFIG_PATH = path.join(root, 'config.json');
process.env.QUIZ_BRANDING_PATH = path.join(root, 'branding.json'); // does not exist until a test writes it, so defaults apply

const { hashPassword } = require('../server/password');
fs.writeFileSync(
  process.env.QUIZ_CONFIG_PATH,
  JSON.stringify({
    port: 0,
    cookieSecret: crypto.randomBytes(16).toString('hex'),
    adminPasswordHash: hashPassword(TEST_PASSWORD),
    sessionHours: 1,
  })
);

function cleanup() {
  fs.rmSync(root, { recursive: true, force: true });
}
process.on('exit', cleanup);

module.exports = { root, TEST_PASSWORD, cleanup };
