// "npm run check-public -- <address>": finds out why a public (tunnel) address does not work.
//
//   npm run check-public -- https://some-words.trycloudflare.com
//   npm run check-public            (checks the address in config.json, "publicBaseUrl", if there is one)
//
// It checks, in order: this app on this computer, the address in DNS as THIS computer sees it, the address in
// public DNS (1.1.1.1 / 8.8.8.8), then an HTTPS request through the address. Then it says what is wrong.
const dns = require('dns');

const PUBLIC_DNS = ['1.1.1.1', '8.8.8.8'];

async function systemDns(host) {
  try {
    return { ok: true, addresses: (await dns.promises.resolve4(host)).concat([]) };
  } catch (err) {
    try {
      const r = await dns.promises.lookup(host, { all: true });
      return { ok: r.length > 0, addresses: r.map((a) => a.address) };
    } catch (e) {
      return { ok: false, error: e.code || e.message };
    }
  }
}

async function publicDns(host) {
  const found = {};
  for (const server of PUBLIC_DNS) {
    try {
      const resolver = new dns.promises.Resolver();
      resolver.setServers([server]);
      found[server] = { ok: true, addresses: await resolver.resolve4(host) };
    } catch (err) {
      found[server] = { ok: false, error: err.code || err.message };
    }
  }
  return found;
}

async function http(url, fetchFn = fetch) {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(8000), redirect: 'manual' });
    return { ok: true, status: res.status, body: (await res.text()).slice(0, 200).trim() };
  } catch (err) {
    return { ok: false, error: (err.cause && (err.cause.code || err.cause.message)) || err.code || err.message };
  }
}

// Turns the facts into a verdict: { problem, fix[] }.
function diagnose(f) {
  const out = [];
  if (!f.local.ok || f.local.status !== 200) {
    out.push({
      problem: `The app itself does not answer on this computer (${f.localUrl}).`,
      fix: ['Start the app (npm run public starts it for you) and keep that window open.'],
    });
    return out;
  }
  const pub = Object.values(f.publicDns);
  const publicKnows = pub.some((r) => r.ok);
  if (!f.systemDns.ok && !publicKnows) {
    out.push({
      problem: 'The address does not exist on the internet (no DNS record at all).',
      fix: [
        'The tunnel is not running, or this is an old address: every npm run public gives a NEW address.',
        'Look at the window where npm run public is running. If it stopped, start it again and use the NEW link it prints.',
        'If it is running, compare its address letter by letter with the one you are opening.',
        'Make sure you ran git pull, so the script waits until the address is published.',
      ],
    });
    return out;
  }
  if (!f.systemDns.ok && publicKnows) {
    out.push({
      problem: 'The address exists, but THIS computer (or its router / DNS server) cannot find it.',
      fix: [
        'Windows: run  ipconfig /flushdns  and try again.',
        'Set this computer\'s DNS to 1.1.1.1 and 8.8.8.8 (Network settings), or restart the router.',
        'A filtering DNS (Pi-hole, a "family" DNS, a school or company network) may block trycloudflare.com. Try mobile data.',
        'Other devices on other networks may already work: test with a phone on mobile data.',
      ],
    });
    return out;
  }
  if (!f.remote.ok) {
    out.push({
      problem: `The address exists in DNS, but connecting to it fails (${f.remote.error}).`,
      fix: [
        'A firewall, antivirus, VPN or proxy on this network blocks Cloudflare. Turn the VPN off or try mobile data.',
        'If it works on mobile data, the network you are on blocks it.',
      ],
    });
    return out;
  }
  const s = f.remote.status;
  if (s === 200 && f.remote.body === 'ok') {
    out.push({ problem: null, fix: ['The address works. If a player still cannot open it, it is their network or an old link/QR code from an earlier run.'] });
    if (f.play && f.play.ok && f.play.status >= 400) out.push({ problem: `The player page answers with status ${f.play.status}.`, fix: ['Check the link: /play/?s=<CODE> with a session that is still open.'] });
    return out;
  }
  if (s === 530 || s === 1033 || s === 1016 || /1033|tunnel/i.test(f.remote.body)) {
    out.push({ problem: `Cloudflare knows the address but no tunnel is connected to it (status ${s}).`, fix: ['The tunnel stopped (window closed, computer asleep, connection lost). Start npm run public again and use the new link.'] });
    return out;
  }
  if (s === 502 || s === 504 || s === 523 || s === 524) {
    out.push({ problem: `The tunnel is connected, but it cannot reach the app (status ${s}).`, fix: ['The app is not running on the port the tunnel points to. Restart npm run public.'] });
    return out;
  }
  if (s === 403 || s === 404) {
    out.push({ problem: `The address answers, but not with this app's check page (status ${s}).`, fix: ['Update the app (git pull) and restart; the new version has the /healthz check.', 'If you did, another program may be using the port.'] });
    return out;
  }
  out.push({ problem: `Unexpected answer from the address: status ${s} ${f.remote.body}`, fix: ['Send this report to whoever helps you with the app.'] });
  return out;
}

async function gather(address, port, io = {}) {
  const base = address.replace(/\/+$/, '');
  const u = new URL(base);
  const localUrl = `http://localhost:${port}/healthz`;
  const doHttp = io.http || http;
  return {
    address: base,
    host: u.hostname,
    localUrl,
    local: await doHttp(localUrl),
    systemDns: await (io.systemDns || systemDns)(u.hostname),
    publicDns: await (io.publicDns || publicDns)(u.hostname),
    remote: await doHttp(`${base}/healthz`),
    play: await doHttp(`${base}/play/`),
  };
}

const line = (ok, text) => `  ${ok ? '[ OK ]' : '[FAIL]'} ${text}`;

function format(f, verdict) {
  const lines = [`Checking ${f.address}`, ''];
  lines.push(line(f.local.ok && f.local.status === 200, `App on this computer (${f.localUrl}): ${f.local.ok ? `status ${f.local.status}` : f.local.error}`));
  lines.push(line(f.systemDns.ok, `DNS as this computer sees it: ${f.systemDns.ok ? f.systemDns.addresses.join(', ') : f.systemDns.error}`));
  for (const [server, r] of Object.entries(f.publicDns)) lines.push(line(r.ok, `Public DNS ${server}: ${r.ok ? r.addresses.join(', ') : r.error}`));
  lines.push(line(f.remote.ok && f.remote.status === 200, `HTTPS through the address (/healthz): ${f.remote.ok ? `status ${f.remote.status} ${f.remote.body.slice(0, 60)}` : f.remote.error}`));
  lines.push('');
  for (const v of verdict) {
    lines.push(v.problem ? `PROBLEM: ${v.problem}` : `RESULT: ${v.fix[0]}`);
    if (v.problem) v.fix.forEach((x) => lines.push(`  - ${x}`));
  }
  return lines.join('\n');
}

async function main() {
  const { config } = require('../server/config');
  const arg = process.argv[2];
  const address = arg || config.publicBaseUrl;
  if (!address || !/^https?:\/\//i.test(address)) {
    console.error('Give the address to check, for example:\n  npm run check-public -- https://some-words.trycloudflare.com');
    process.exit(1);
  }
  const facts = await gather(address, config.port);
  console.log(format(facts, diagnose(facts)));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { diagnose, gather, format };
