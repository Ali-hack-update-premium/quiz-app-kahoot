// Test helpers for talking to the real server with socket.io-client.
const { io } = require('socket.io-client');

function connect(base, namespace, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = io(`${base}${namespace}`, { transports: ['websocket'], reconnection: false, forceNew: true, ...options });
    socket.states = [];
    socket.on('state', (s) => socket.states.push(s));
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });
}

const call = (socket, event, payload) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${event}`)), 3000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });

// Resolves with the first 'state' (already received or new) that satisfies the test.
function waitState(socket, test, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const found = socket.states.find(test);
    if (found) return resolve(found);
    const timer = setTimeout(() => {
      socket.off('state', onState);
      reject(new Error(`state not reached; last: ${JSON.stringify((socket.states.at(-1) || {}).phase)}`));
    }, timeoutMs);
    function onState(s) {
      if (test(s)) {
        clearTimeout(timer);
        socket.off('state', onState);
        resolve(s);
      }
    }
    socket.on('state', onState);
  });
}

module.exports = { connect, call, waitState };
