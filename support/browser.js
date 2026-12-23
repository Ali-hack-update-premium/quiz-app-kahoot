// Test helper: finds Chrome on this computer and starts it headless. Returns null when there is no Chrome,
// so browser tests can skip themselves instead of failing. Set CHROME_PATH to use a specific browser.
const fs = require('fs');

const CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findChrome() {
  return CANDIDATES.find((p) => p && fs.existsSync(p)) || null;
}

async function launch() {
  const executablePath = findChrome();
  if (!executablePath) return null;
  const puppeteer = require('puppeteer-core');
  return puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--window-size=1280,900', '--lang=en-US'],
    defaultViewport: { width: 1280, height: 900 },
  });
}

module.exports = { findChrome, launch };
