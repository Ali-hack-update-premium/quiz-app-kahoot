// Stand-in for cloudflared in tests. FAKE_MODE: quick (default), named, silent, die.
const mode = process.env.FAKE_MODE || 'quick';

if (mode === 'die') {
  console.error('ERR failed to create tunnel: simulated failure');
  process.exit(1);
}
if (mode === 'quick') {
  setTimeout(() => {
    console.error('INF Requesting new quick Tunnel on trycloudflare.com...');
    console.error('INF +--------------------------------------------------------------+');
    console.error('INF |  Your quick Tunnel has been created! Visit it at:            |');
    console.error('INF |  https://Fake-Test-Tunnel.trycloudflare.com                  |');
    console.error('INF +--------------------------------------------------------------+');
  }, 50);
  // like the real thing, the connection is registered a little AFTER the address is printed
  setTimeout(() => console.error('INF Registered tunnel connection connIndex=0 location=fra01'), 400);
}
if (mode === 'named') {
  setTimeout(() => console.error('INF Registered tunnel connection connIndex=0 location=fra01'), 50);
}
// silent mode prints nothing. Stay alive until killed, like the real thing.
setInterval(() => {}, 1000);
