// The connection to the table server. Reconnects on its own (free hosts sleep
// and phones drop sockets when the screen locks) and sits the player back
// down in the same seat.

const handlers = {};
let ws = null;
let queue = [];
let retry = 0;
let wantOpen = false;
let onOpenHook = null;

export function on(type, fn) {
  handlers[type] = fn;
}

function emit(type, payload) {
  handlers[type]?.(payload);
}

export function connect(onOpen) {
  wantOpen = true;
  onOpenHook = onOpen || onOpenHook;
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  ws = new WebSocket(url);
  ws.onopen = () => {
    retry = 0;
    emit('status', 'open');
    onOpenHook?.();
    const pending = queue;
    queue = [];
    for (const m of pending) ws.send(JSON.stringify(m));
  };
  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    emit(msg.type, msg);
  };
  ws.onclose = () => {
    ws = null;
    if (!wantOpen) return;
    emit('status', 'closed');
    retry = Math.min(retry + 1, 6);
    setTimeout(() => connect(), 300 * 2 ** retry);
  };
  ws.onerror = () => {};
}

export function send(msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  else {
    queue.push(msg);
    connect();
  }
}

export function isOpen() {
  return !!ws && ws.readyState === 1;
}

// Phones freeze background tabs; check the line as soon as the page is back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wantOpen && !isOpen()) connect();
});
