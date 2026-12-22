// "npm run public": starts the Cloudflare tunnel, reads its public address, then starts the app with
// that address so the QR code and player links use it. Stops both when you press Ctrl+C.
//
//   Quick tunnel (default): free, no setup, but the address changes every time.
//   Named tunnel: set "tunnelName" and "publicBaseUrl" in config.json for a fixed address.
const path = require('path');
const dns = require('dns');
const { spawn } = require('child_process');

const DOWNLOAD_URL = 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/';
const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

function extractTunnelUrl(text) {
  const m = QUICK_URL.exec(String(text || ''));
  return m ? m[0].toLowerCase() : null;
}

// A quick tunnel prints its address as soon as it is ASKED for, but the address only exists on the internet once the
// connection is registered (and its DNS record is published a moment later). Opening it earlier gives
// DNS_PROBE_FINISHED_NXDOMAIN, and the computer or router then remembers that "no" for a while. So we wait for both.
function quickReady(output) {
  const url = extractTunnelUrl(output);
  return url && /registered tunnel connection/i.test(String(output)) ? url : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PUBLIC_DNS = ['1.1.1.1', '8.8.8.8'];

async function publicDnsHasAddress(host) {
  try {
    const resolver = new dns.promises.Resolver();
    resolver.setServers(PUBLIC_DNS);
    return (await resolver.resolve4(host)).length > 0;
  } catch {
    return false;
  }
}

async function answersOk(url, fetchFn) {
  try {
    const res = await fetchFn(`${url}/healthz`, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
    return res.status === 200 && (await res.text()).trim() === 'ok';
  } catch {
    return false;
  }
}

// Polls the public address until the app answers through it. Returns
//   { status: 'ok' }            players can join
//   { status: 'local-dns' }     the internet knows the address, but THIS computer's DNS has not caught up yet
//   { status: 'not-published' } the address is not published yet (give it a minute)
async function waitUntilReachable(url, { fetchFn = fetch, publicDns = publicDnsHasAddress, wait = sleep, timeoutMs = 90000, intervalMs = 2000, onTick = () => {} } = {}) {
  const host = new URL(url).hostname;
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await answersOk(url, fetchFn)) return { status: 'ok' };
    if (Date.now() >= end) return { status: (await publicDns(host)) ? 'local-dns' : 'not-published' };
    onTick();
    await wait(intervalMs);
  }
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
      // 127.0.0.1, not "localhost": on Windows localhost can mean IPv6 (::1) first, where the app is not listening (502).
      // http2 over TCP 443 passes more routers and firewalls than the default QUIC (UDP).
      args: ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${config.port}`],
      ready: quickReady,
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

  if (!config.tunnelName) {
    process.stdout.write('Waiting for the public address to go live');
    const check = await waitUntilReachable(run.url, { onTick: () => process.stdout.write('.') });
    console.log(check.status === 'ok' ? ' ready.' : ' not reachable yet.');
    if (check.status === 'local-dns') {
      console.log('\n  The address is live on the internet, but this computer\'s DNS has not picked it up yet.');
      console.log('  Players on other networks can already use it. On this computer run:  ipconfig /flushdns  (Windows)');
    } else if (check.status === 'not-published') {
      console.log('\n  The address is not published yet. Wait a minute and reload it. If it still fails, stop (Ctrl+C) and run npm run public again.');
    }
  }
  console.log('\n==============================================================');
  console.log(`  Players can join from anywhere:  ${run.url}`);
  if (!config.tunnelName) console.log('  This address is NEW every time you start: old QR codes and links stop working.');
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

module.exports = { extractTunnelUrl, quickReady, waitUntilReachable, startTunnel, startPublic };
