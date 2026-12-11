// The table as this tablet knows it. Our own actions show straight away as
// predictions laid over the server's last word, and fall away once the
// server has answered them.

import { send } from './net.js';
import { mayEnter, settleInZone, relativeSeat, landingSpot } from '../shared/rules.js';

export const session = { code: '', player: '', key: '' };
let fromServer = null;
let acked = 0;
let seq = 0;
let pending = [];
let shown = null;
const listeners = [];

export const onChange = (fn) => listeners.push(fn);
const changed = (why) => listeners.forEach((fn) => fn(why));

export function serverSaid(table, ack) {
  fromServer = table;
  acked = ack;
  pending = pending.filter((p) => p.seq > ack);
  rebuild();
  changed('server');
}

// A new connection starts counting answers again: drop what was in flight.
export function newLine() {
  pending = [];
  seq = acked = 0;
}

export function forget() {
  fromServer = shown = null;
  pending = [];
  seq = acked = 0;
}

function rebuild() {
  if (!fromServer) { shown = null; return; }
  shown = structuredClone(fromServer);
  for (const p of pending) predict(shown, p.action);
}

export const table = () => shown;

// Sends an action and shows what it will do right away.
export function act(action) {
  const a = { ...action, seq: ++seq };
  send(a);
  if (!shown) return;
  if (PREDICTABLE.has(a.type)) {
    pending.push({ seq: a.seq, action: a });
    predict(shown, a);
    changed('mine');
  }
}

// ---------- Lookups ----------
export const me = () => shown?.seats.find((s) => s.id === shown.you) || null;
export const seatOf = (id) => shown?.seats.find((s) => s.id === id) || null;
export const others = () => shown?.seats.filter((s) => s.id !== shown.you) || [];
export const relative = (s) => relativeSeat(me().place, s.place);
export const PILE_ZONES = ['battlefield', 'hand', 'graveyard', 'exile', 'command'];

export function find(id, t = shown) {
  for (const s of t?.seats || []) {
    for (const zone of PILE_ZONES) {
      const i = s[zone].findIndex((c) => c.id === id);
      if (i >= 0) return { card: s[zone][i], seat: s, zone, index: i };
    }
  }
  return null;
}

// ---------- Predictions ----------
const PREDICTABLE = new Set(['move', 'tap', 'counter', 'life', 'commanderDamage', 'turnOver']);
function predict(t, a) {
  const hit = a.card ? find(a.card, t) : null;
  const c = hit?.card;
  switch (a.type) {
    case 'move': {
      const to = t.seats.find((s) => s.id === a.to);
      if (!hit || !to || !mayEnter({ ...c, zone: hit.zone }, a.zone, to.id)) return;
      hit.seat[hit.zone].splice(hit.index, 1);
      hit.seat.count[hit.zone]--;
      to.count[a.zone]++;
      if (a.zone === 'library') return;
      if (c.token && a.zone !== 'battlefield') return;
      let spot = a.x !== undefined ? { x: a.x, y: a.y } : null;
      if (!spot && a.zone === 'battlefield' && hit.seat !== to) spot = landingSpot(relativeSeat(to.place, hit.seat.place));
      settleInZone(c, a.zone, hit.zone, spot);
      if (a.zone === 'battlefield' && a.faceDown !== undefined) c.faceDown = a.faceDown;
      if (hit.seat !== to) { c.from = hit.seat.id; c.at = Date.now(); }
      const list = to[a.zone];
      if (Number.isInteger(a.index) && a.zone !== 'battlefield') list.splice(Math.min(a.index, list.length), 0, c);
      else list.push(c);
      return;
    }
    case 'tap':
      if (hit?.zone === 'battlefield') c.tapped = typeof a.tapped === 'boolean' ? a.tapped : !c.tapped;
      return;
    case 'turnOver':
      if (hit?.zone !== 'battlefield') return;
      if (c.back && !c.faceDown && !a.faceDown) c.transformed = !c.transformed; else c.faceDown = !c.faceDown;
      return;
    case 'counter':
      if (hit?.zone === 'battlefield') c.counters = (c.counters || 0) + a.by;
      return;
    case 'life': {
      const s = t.seats.find((x) => x.id === a.player);
      if (s) s.life = a.set !== undefined ? a.set : s.life + a.by;
      return;
    }
    case 'commanderDamage': {
      const s = t.seats.find((x) => x.id === a.player);
      if (!s) return;
      const was = s.commanderDamage[a.commander] || 0;
      const now = Math.max(0, was + a.by);
      s.commanderDamage[a.commander] = now;
      s.life -= now - was;
    }
  }
}
