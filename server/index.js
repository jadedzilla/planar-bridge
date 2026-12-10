// Planar Bridge server: serves the web app, keeps every table in memory and
// relays changes over WebSockets. Pictures players bring (playmats, card
// backs, custom card art) are uploaded over plain HTTP and kept with the table.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const IDLE_MS = 6 * 60 * 60 * 1000; // an empty table is forgotten after 6 hours
const MAX_ROOMS = 300;

// Upload limits. Pictures are shrunk to JPEGs on the device before they're sent.
const LIMITS = { mat: 400 * 1024, back: 160 * 1024, art: 220 * 1024 };
const ART_PER_PLAYER = 16 * 1024 * 1024;
const ALL_PICTURES = 220 * 1024 * 1024; // the whole server, to stay well inside a small host's memory

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const rooms = new Map();
const pictures = new Map(); // room code -> player id -> { mat, back, art: Map }
let pictureBytes = 0;

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 5 }, () => letters[crypto.randomInt(letters.length)]).join('');
  while (rooms.has(code));
  return code;
}

function picturesOf(code, playerId) {
  let byPlayer = pictures.get(code);
  if (!byPlayer) pictures.set(code, (byPlayer = new Map()));
  let p = byPlayer.get(playerId);
  if (!p) byPlayer.set(playerId, (p = { mat: null, back: null, art: new Map() }));
  return p;
}
function forgetPictures(code, playerId) {
  const byPlayer = pictures.get(code);
  if (!byPlayer) return;
  for (const [id, p] of byPlayer) {
    if (playerId && id !== playerId) continue;
    pictureBytes -= (p.mat?.length || 0) + (p.back?.length || 0);
    for (const b of p.art.values()) pictureBytes -= b.length;
    byPlayer.delete(id);
  }
  if (!byPlayer.size) pictures.delete(code);
}
function artBytes(p) {
  let n = 0;
  for (const b of p.art.values()) n += b.length;
  return n;
}

// ---------- HTTP ----------
function readBody(req, max) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { resolve(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(size > max ? null : Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}
const isJpeg = (b) => b && b.length > 4 && b[0] === 0xff && b[1] === 0xd8;

function end(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

// /pic/<code>/<player>/<mat|back|art>[/<art id>]
async function pictureRoute(req, res, [, code, playerId, kind, artId]) {
  const room = rooms.get(code);
  const player = room && room.player(playerId);
  if (!player) return end(res, 404);
  const store = picturesOf(code, playerId);

  if (req.method === 'GET' || req.method === 'HEAD') {
    const buf = kind === 'art' ? store.art.get(artId) : store[kind];
    if (!buf) return end(res, 404);
    // Each upload gets a new version (or art id), so a picture can be cached for good.
    return end(res, 200, req.method === 'HEAD' ? undefined : buf, {
      'Content-Type': 'image/jpeg',
      'Content-Length': buf.length,
      'Cache-Control': 'private, max-age=31536000, immutable',
    });
  }

  // Only the player themself can change their pictures.
  if (req.headers['x-player-key'] !== player.key) return end(res, 403);
  if ((kind === 'art') !== !!artId) return end(res, 404);

  if (req.method === 'DELETE' && kind !== 'art') {
    pictureBytes -= store[kind]?.length || 0;
    store[kind] = null;
    player.assets[kind] = 0;
    broadcast(room);
    return end(res, 204);
  }
  if (req.method !== 'PUT') return end(res, 405);
  if (kind === 'art' && store.art.has(artId)) return end(res, 204);

  const buf = await readBody(req, LIMITS[kind]);
  if (!buf) return end(res, 413);
  if (!isJpeg(buf)) return end(res, 415);
  const old = kind === 'art' ? 0 : store[kind]?.length || 0;
  if (pictureBytes - old + buf.length > ALL_PICTURES) return end(res, 507);

  if (kind === 'art') {
    if (artBytes(store) + buf.length > ART_PER_PLAYER) {
      // Make room by letting go of pictures no card on the table uses.
      const used = new Set();
      for (const c of room.cards.values()) if (c.owner === playerId) used.add(c.art).add(c.artBack);
      for (const [id, b] of store.art) if (!used.has(id)) { pictureBytes -= b.length; store.art.delete(id); }
      if (artBytes(store) + buf.length > ART_PER_PLAYER) return end(res, 507);
    }
    store.art.set(artId, buf);
    pictureBytes += buf.length;
    room.touched = Date.now();
    return end(res, 201);
  }
  pictureBytes += buf.length - old;
  store[kind] = buf;
  player.assets[kind] = (player.assets[kind] || 0) + 1;
  room.touched = Date.now();
  broadcast(room);
  return end(res, 201);
}

function staticFile(req, res, pathname) {
  if (pathname === '/' || /^\/s\/[A-Za-z0-9]{5}\/?$/.test(pathname)) pathname = '/index.html';
  const file = path.normalize(path.join(PUBLIC, pathname));
  if (!file.startsWith(PUBLIC + path.sep)) return end(res, 403);
  fs.readFile(file, (err, data) => {
    if (err) return end(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    end(res, 200, data, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
  });
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return end(res, 400); }
  if (pathname === '/healthz') return end(res, 200, 'ok', { 'Content-Type': 'text/plain' });
  const pic = pathname.match(/^\/pic\/([A-Z0-9]{5})\/([\w-]{1,64})\/(mat|back|art)(?:\/([\w-]{1,40}))?$/);
  if (pic) {
    pictureRoute(req, res, pic).catch((e) => { console.error(e); if (!res.headersSent) end(res, 500); });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405);
  staticFile(req, res, pathname);
});

// ---------- WebSocket ----------
const sockets = new Map(); // room code -> Set of sockets

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}
function broadcast(room) {
  for (const ws of sockets.get(room.code) || []) {
    if (ws.playerId) send(ws, { type: 'state', state: room.view(ws.playerId) });
  }
}
function seat(ws, room, player) {
  if (ws.room && ws.room !== room) sockets.get(ws.room.code)?.delete(ws);
  ws.room = room;
  ws.playerId = player.id;
  if (!sockets.has(room.code)) sockets.set(room.code, new Set());
  sockets.get(room.code).add(ws);
  send(ws, { type: 'joined', code: room.code, playerId: player.id, key: player.key });
  broadcast(room);
}
function stillHere(room, playerId) {
  for (const ws of sockets.get(room.code) || []) if (ws.playerId === playerId) return true;
  return false;
}

function handle(ws, msg) {
  if (msg.type === 'create') {
    if (rooms.size >= MAX_ROOMS) return send(ws, { type: 'error', error: 'The server is full right now. Try again in a little while.' });
    const room = new Room(newCode(), Number(msg.startingLife));
    rooms.set(room.code, room);
    return seat(ws, room, room.join(msg.name));
  }
  if (msg.type === 'join') {
    const room = rooms.get(String(msg.code || '').toUpperCase().trim());
    if (!room) return send(ws, { type: 'error', error: 'No table with that code. Check the code, or start a new table.', gone: true });
    const p = room.join(msg.name, msg.playerId, msg.key);
    if (typeof p === 'string') return send(ws, { type: 'error', error: p, gone: !!msg.playerId });
    return seat(ws, room, p);
  }

  const room = ws.room;
  const me = room && room.player(ws.playerId);
  if (!me) return send(ws, { type: 'error', error: 'You are not at a table.' });

  if (msg.type === 'leave') {
    room.leave(me);
    forgetPictures(room.code, me.id);
    for (const other of sockets.get(room.code) || []) {
      if (other.playerId === me.id) { other.playerId = null; send(other, { type: 'left' }); }
    }
    return broadcast(room);
  }
  if (msg.type === 'loadDeck') {
    const art = picturesOf(room.code, me.id).art;
    room.loadDeck(me, msg.cards, art);
    return broadcast(room);
  }
  const { changed, reply } = room.act(me, msg);
  if (reply) send(ws, reply);
  if (changed) broadcast(room);
}

// Room for a long deck list (300 cards of names and image links) and then some.
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });
wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  // A bad message closes this one connection (the device reconnects); it never takes the server down.
  ws.on('error', (e) => console.error('socket error:', e.code || e.message));
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;
    try { handle(ws, msg); } catch (e) { console.error(e); }
  });
  ws.on('close', () => {
    const room = ws.room;
    if (!room) return;
    sockets.get(room.code)?.delete(ws);
    const p = ws.playerId && room.player(ws.playerId);
    if (p && !stillHere(room, p.id)) {
      p.connected = false;
      broadcast(room);
    }
  });
});

// Keep connections alive through proxies, and forget tables nobody has used in a while.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
  for (const [code, room] of rooms) {
    if (!sockets.get(code)?.size && Date.now() - room.touched > IDLE_MS) {
      rooms.delete(code);
      sockets.delete(code);
      forgetPictures(code);
    }
  }
}, 30000).unref();

server.listen(PORT, () => console.log(`Planar Bridge is running on http://localhost:${PORT}`));
