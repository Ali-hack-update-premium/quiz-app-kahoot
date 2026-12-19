// "npm run public": starts the Cloudflare tunnel, reads its public address, then starts the app with
// that address so the QR code and player links use it. Stops both when you press Ctrl+C.
//
//   Quick tunnel (default): free, no setup, but the address changes every time.
//   Named tunnel: set "tunnelName" and "publicBaseUrl" in config.json for a fixed address.
const path = require('path');
const { spawn } = require('child_process');

const DOWNLOAD_URL = 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/';
const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

function extractTunnelUrl(text) {
  const m = QUICK_URL.exec(String(text || ''));
  return m ? m[0].toLowerCase() : null;
}

const tail = (s, n = 1500) => (s.length > n ? s.slice(-n) : s);

// Starts the tunnel and resolves once `ready(output)` returns the public address.
function startTunnel({ command, args, env = {}, ready, timeoutMs = 45000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    let settled = false;
    const finish = (err, url) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        child.kill();
        reject(err);
      } else {
        resolve({ child, url });
      }
    };
    const timer = setTimeout(
      () => finish(new Error(`The tunnel did not report a public address within ${Math.round(timeoutMs / 1000)} seconds.\n${tail(output)}`)),
      timeoutMs
    );
    const onData = (chunk) => {
      output = tail(output + chunk, 8000); // keep reading so the pipe never fills up
      if (!settled) {
        const url = ready(output);
        if (url) finish(null, url);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) =>
      finish(
        err.code === 'ENOENT'
          ? new Error(`Could not find "${command}". Install cloudflared and make sure it is on your PATH:\n${DOWNLOAD_URL}`)
          : err
      )
    );
    child.on('exit', (code) => finish(new Error(`The tunnel stopped (exit code ${code}).\n${tail(output)}`)));
  });
}

// Starts the tunnel, then the app with PUBLIC_BASE_URL set. Returns controls for stopping both.
async function startPublic({ tunnel, app, forwardOutput = true, onExit = () => {} }) {
  const { child: tunnelProcess, url } = await startTunnel(tunnel);

  const appProcess = spawn(app.command, app.args, {
    env: { ...process.env, ...app.env, PUBLIC_BASE_URL: url },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let appOutput = '';
  appProcess.stdout.on('data', (d) => {
    appOutput += d;
    if (forwardOutput) process.stdout.write(d);
  });
  appProcess.stderr.on('data', (d) => {
    appOutput += d;
    if (forwardOutput) process.stderr.write(d);
  });

  let stopping = false;
  let exitedCount = 0;
  let codeToReport = 0;
  let resolveExited;
  const exited = new Promise((r) => (resolveExited = r));

  const stop = () => {
    if (stopping) return;
    stopping = true;
    tunnelProcess.kill();
    appProcess.kill();
  };
  const watch = (proc, label) =>
    proc.on('exit', (code) => {
      if (!stopping) {
        codeToReport = code || 1;
        console.error(`\nThe ${label} stopped unexpectedly. Shutting everything down.`);
        stop();
      }
      if (++exitedCount === 2) {
        resolveExited(codeToReport);
        onExit(codeToReport);
      }
    });
  watch(tunnelProcess, 'tunnel');
  watch(appProcess, 'app');

  return { url, stop, exited, tunnelProcess, appProcess, getAppOutput: () => appOutput };
}

async function main() {
  const { config } = require('../server/config'); // prints a clear message and exits if config.json is missing
  const bin = process.env.CLOUDFLARED_BIN || 'cloudflared';

  let tunnel;
  if (config.tunnelName) {
    if (!config.publicBaseUrl) {
      console.error('config.json has "tunnelName" but no "publicBaseUrl". Add the address of your tunnel, e.g. "https://quiz.yourdomain.com".');
      process.exit(1);
    }
    console.log(`Starting named tunnel "${config.tunnelName}"...`);
    tunnel = {
      command: bin,
      args: ['tunnel', '--no-autoupdate', 'run', config.tunnelName],
      ready: (out) => (/registered tunnel connection/i.test(out) ? config.publicBaseUrl : null),
    };
  } else {
    console.log('Starting a free Cloudflare quick tunnel...');
    tunnel = {
      command: bin,
      args: ['tunnel', '--no-autoupdate', '--url', `http://localhost:${config.port}`],
      ready: extractTunnelUrl,
    };
  }

  const run = await startPublic({
    tunnel,
    app: {
      command: process.execPath,
      args: [path.join(__dirname, '..', 'server', 'index.js')],
      env: { PORT: String(config.port) },
    },
    onExit: (code) => process.exit(code),
  });

  console.log('\n==============================================================');
  console.log(`  Players can join from anywhere:  ${run.url}`);
  console.log(`  Admin (this computer only):      http://localhost:${config.port}/admin/`);
  console.log('  Press Ctrl+C to stop the app and the tunnel.');
  console.log('==============================================================\n');

  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, run.stop);
  process.on('exit', run.stop);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`\n${err.message}\n`);
    process.exit(1);
  });
}

module.exports = { extractTunnelUrl, startTunnel, startPublic };
