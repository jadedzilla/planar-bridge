// The line to the table server. It reconnects by itself (free hosts sleep,
// tablets drop connections when the screen locks) and lets you sit back down.

const handlers = new Map();
let socket = null;
let waiting = [];
let attempts = 0;
let onReconnect = null;

export const on = (type, fn) => handlers.set(type, fn);
const fire = (type, msg) => handlers.get(type)?.(msg);

export function connect(whenOpen) {
  if (whenOpen) onReconnect = whenOpen;
  if (socket && socket.readyState <= 1) return;
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`);
  socket.onopen = () => {
    attempts = 0;
    fire('line', true);
    onReconnect?.();
    for (const m of waiting.splice(0)) socket.send(JSON.stringify(m));
  };
  socket.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    fire(msg.type, msg);
  };
  socket.onclose = () => {
    socket = null;
    fire('line', false);
    attempts = Math.min(attempts + 1, 6);
    setTimeout(() => connect(), 250 * 2 ** attempts);
  };
}

export function send(msg) {
  if (socket?.readyState === 1) socket.send(JSON.stringify(msg));
  else { waiting.push(msg); connect(); }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !socket) connect();
});
