// Planar Bridge server: the web app, every open table (kept in memory), and
// the pictures players bring along (playmats, card backs, custom card art).

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Table } from './table.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FORGET_AFTER = 6 * 3600 * 1000; // an empty table is forgotten after six hours
const MAX_TABLES = 300;
const PICTURE_LIMIT = { mat: 400 * 1024, back: 160 * 1024, art: 220 * 1024 };
const ART_PER_PLAYER = 16 * 1024 * 1024;
const ALL_PICTURES = 220 * 1024 * 1024; // keeps a small host well inside its memory

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json; charset=utf-8',
};

const tables = new Map(); // code -> Table
const listeners = new Map(); // code -> Set of sockets
const pictures = new Map(); // `${code}/${player}` -> { mat, back, art: Map }
let pictureBytes = 0;

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 5 }, () => letters[crypto.randomInt(letters.length)]).join('');
  while (tables.has(code));
  return code;
}

function picturesOf(code, playerId) {
  const key = `${code}/${playerId}`;
  if (!pictures.has(key)) pictures.set(key, { mat: null, back: null, art: new Map() });
  return pictures.get(key);
}
function dropPictures(code, playerId) {
  for (const [key, p] of pictures) {
    if (!key.startsWith(`${code}/`) || (playerId && key !== `${code}/${playerId}`)) continue;
    pictureBytes -= (p.mat?.length || 0) + (p.back?.length || 0);
    for (const b of p.art.values()) pictureBytes -= b.length;
    pictures.delete(key);
  }
}

// ---------- HTTP ----------
function reply(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

function readJpeg(req, max) {
  return new Promise((resolve) => {
    const parts = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) { resolve('too big'); req.destroy(); } else parts.push(chunk);
    });
    req.on('end', () => {
      if (size > max) return;
      const buf = Buffer.concat(parts);
      resolve(buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 ? buf : 'not a jpeg');
    });
    req.on('error', () => resolve('failed'));
  });
}

// /pic/<code>/<player>/<mat|back|art>[/<art id>]
async function pictureRoute(req, res, code, playerId, kind, artId) {
  const table = tables.get(code);
  const player = table?.seat(playerId);
  if (!player || (kind === 'art') !== !!artId) return reply(res, 404);
  const store = picturesOf(code, playerId);

  if (req.method === 'GET' || req.method === 'HEAD') {
    const buf = kind === 'art' ? store.art.get(artId) : store[kind];
    if (!buf) return reply(res, 404);
    // A new upload always gets a new address, so a picture can be cached for good.
    return reply(res, 200, req.method === 'HEAD' ? undefined : buf, {
      'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=31536000, immutable',
    });
  }
  if (req.headers['x-seat-key'] !== player.key) return reply(res, 403); // only you can change your pictures
  if (req.method === 'DELETE' && kind !== 'art') {
    pictureBytes -= store[kind]?.length || 0;
    store[kind] = null;
    player.pictures[kind] = 0;
    broadcast(table);
    return reply(res, 204);
  }
  if (req.method !== 'PUT') return reply(res, 405);
  if (kind === 'art' && store.art.has(artId)) return reply(res, 204);
  const buf = await readJpeg(req, PICTURE_LIMIT[kind]);
  if (typeof buf === 'string') return reply(res, buf === 'too big' ? 413 : 415);
  const replaced = kind === 'art' ? 0 : store[kind]?.length || 0;
  if (pictureBytes - replaced + buf.length > ALL_PICTURES) return reply(res, 507);
  if (kind === 'art') {
    let used = [...store.art.values()].reduce((n, b) => n + b.length, 0);
    if (used + buf.length > ART_PER_PLAYER) {
      // Let go of art no card on the table uses any more.
      const inUse = new Set();
      for (const c of table.cards.values()) if (c.owner === playerId) inUse.add(c.art).add(c.artBack);
      for (const [id, b] of store.art) if (!inUse.has(id)) { store.art.delete(id); pictureBytes -= b.length; used -= b.length; }
      if (used + buf.length > ART_PER_PLAYER) return reply(res, 507);
    }
    store.art.set(artId, buf);
    pictureBytes += buf.length;
    return reply(res, 201);
  }
  store[kind] = buf;
  pictureBytes += buf.length - replaced;
  player.pictures[kind]++;
  broadcast(table);
  return reply(res, 201);
}

async function serveFile(req, res, pathname) {
  if (pathname === '/' || /^\/s\/[A-Za-z0-9]{5}\/?$/.test(pathname)) pathname = '/index.html';
  const file = path.normalize(path.join(ROOT, pathname));
  if (!file.startsWith(ROOT + path.sep)) return reply(res, 403);
  try {
    const body = await readFile(file);
    reply(res, 200, req.method === 'HEAD' ? undefined : body, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
  } catch {
    reply(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  }
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname); } catch { return reply(res, 400); }
  if (pathname === '/healthz') return reply(res, 200, 'ok');
  const pic = pathname.match(/^\/pic\/([A-Z0-9]{5})\/([\w-]{1,64})\/(mat|back|art)(?:\/([\w-]{1,40}))?$/);
  if (pic) {
    pictureRoute(req, res, ...pic.slice(1)).catch((e) => { console.error(e); if (!res.headersSent) reply(res, 500); });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405);
  serveFile(req, res, pathname);
});

// ---------- Live updates ----------
function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}
function broadcast(table) {
  for (const ws of listeners.get(table.code) || []) {
    if (ws.playerId) send(ws, { type: 'table', table: table.viewFor(ws.playerId), ack: ws.ack || 0 });
  }
}
function join(ws, table, player) {
  if (ws.table && ws.table !== table) listeners.get(ws.table.code)?.delete(ws);
  ws.table = table;
  ws.playerId = player.id;
  if (!listeners.has(table.code)) listeners.set(table.code, new Set());
  listeners.get(table.code).add(ws);
  send(ws, { type: 'seated', code: table.code, player: player.id, key: player.key });
  broadcast(table);
}

function handle(ws, msg) {
  if (msg.type === 'open') {
    if (tables.size >= MAX_TABLES) return send(ws, { type: 'problem', text: 'The server is busy right now. Try again in a few minutes.' });
    const table = new Table(newCode(), Number(msg.life));
    tables.set(table.code, table);
    return join(ws, table, table.sitDown(msg.name));
  }
  if (msg.type === 'join') {
    const table = tables.get(String(msg.code || '').trim().toUpperCase());
    if (!table) return send(ws, { type: 'problem', text: 'There is no table with that code. Check it, or start a new table.', gone: true });
    const p = table.sitDown(msg.name, msg.player, msg.key);
    if (typeof p === 'string') return send(ws, { type: 'problem', text: p, gone: !!msg.player });
    return join(ws, table, p);
  }

  const table = ws.table;
  const me = table?.seat(ws.playerId);
  if (!me) return send(ws, { type: 'problem', text: 'You are not at a table.' });
  if (Number.isInteger(msg.seq)) ws.ack = msg.seq;

  if (msg.type === 'leave') {
    table.standUp(me);
    dropPictures(table.code, me.id);
    for (const other of listeners.get(table.code) || []) {
      if (other.playerId === me.id) { other.playerId = null; send(other, { type: 'left' }); }
    }
    return broadcast(table);
  }
  if (msg.type === 'deck') {
    table.bringDeck(me, msg.cards, picturesOf(table.code, me.id).art);
    return broadcast(table);
  }
  const { changed, reply: answer } = table.act(me, msg);
  if (answer) send(ws, answer);
  // Always answer, so the sender's prediction is settled even if nothing changed.
  if (changed) broadcast(table);
  else send(ws, { type: 'table', table: table.viewFor(me.id), ack: ws.ack || 0 });
}

const wss = new WebSocketServer({ server, path: '/live', maxPayload: 512 * 1024 });
wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  // A bad message only closes this one connection; the tablet reconnects.
  ws.on('error', (e) => console.error('socket:', e.code || e.message));
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;
    try { handle(ws, msg); } catch (e) { console.error(e); }
  });
  ws.on('close', () => {
    const table = ws.table;
    if (!table) return;
    listeners.get(table.code)?.delete(ws);
    const p = ws.playerId && table.seat(ws.playerId);
    if (p && ![...(listeners.get(table.code) || [])].some((o) => o.playerId === p.id)) {
      p.online = false;
      broadcast(table);
    }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
  for (const [code, table] of tables) {
    if (!listeners.get(code)?.size && Date.now() - table.lastUsed > FORGET_AFTER) {
      tables.delete(code);
      listeners.delete(code);
      dropPictures(code);
    }
  }
}, 30_000).unref();

server.listen(PORT, () => console.log(`Planar Bridge on http://localhost:${PORT}`));
