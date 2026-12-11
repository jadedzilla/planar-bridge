// Draws the table: the tabletop, a mat at each place, every card where it
// lies, other players' hands held at their edge, and your own hand along
// the bottom of the screen. Cards keep their element as they move, so a
// card handed across the table slides over the real gap between mats.

import { el, $, playmatUrl, cardBackUrl, plural } from './util.js';
import { makeCard, dressCard } from './cards.js';
import { table, me, find } from './model.js';
import {
  MAT_W, MAT_H, CARD_W, CARD_H, tableSize, PILE_SPOTS, COMMAND_SPOT,
  fromMat, spotToMat, placeAngle, handSpot, matCentre, rotate,
} from './world.js';
import { cam, toScreen, toTable, handRoom, onMove } from './camera.js';

const worldEl = () => $('#world');
const cardEls = new Map(); // table cards
const handEls = new Map(); // your hand
const mats = new Map();
const handoff = new Map(); // cards just picked up off the table into your hand
let where = new Map(); // card id -> { holder, place, zone, index }
export const view = { mode: 'seat', place: 0 }; // seat | table | lean | free
export const held = new Set(); // cards a finger is holding (drawn by touch.js)

export const cardEl = (id) => cardEls.get(id) || handEls.get(id) || null;
export const isMine = (id) => handEls.has(id);

// ---------- Poses ----------
// A pose is where a card lies on the table: { x, y, a (radians), s (scale) }.
const poseCss = (p) => `translate(${p.x}px, ${p.y}px) rotate(${p.a}rad) scale(${p.s || 1})`;
export function pileWorld(place, zone, k = 0) {
  const spot = zone === 'command' ? { x: COMMAND_SPOT.x + k * 24, y: COMMAND_SPOT.y + k * 24 } : PILE_SPOTS[zone];
  return { ...fromMat(place, spot), a: placeAngle(place), s: 1 };
}
function poseFor(seat, zone, c, i, list) {
  const place = seat.place;
  if (zone === 'battlefield') {
    return { ...fromMat(place, spotToMat(c.x ?? 0.5, c.y ?? 0.5)), a: placeAngle(place) + (c.tapped ? Math.PI / 2 : 0), s: 1 };
  }
  if (zone === 'hand') {
    const h = handSpot(place, i, list.length);
    return { x: h.x, y: h.y, a: placeAngle(place) + h.turn, s: 0.82 };
  }
  return pileWorld(place, zone, zone === 'command' ? i : 0);
}

// The cards each seat shows on the table, with their poses.
function onTable(t) {
  const out = [];
  for (const s of t.seats) {
    s.battlefield.forEach((c, i, l) => out.push({ c, s, zone: 'battlefield', z: 100 + i, pose: poseFor(s, 'battlefield', c, i, l) }));
    for (const zone of ['graveyard', 'exile']) {
      const l = s[zone];
      l.slice(-2).forEach((c, k) => out.push({ c, s, zone, z: 20 + k, pose: poseFor(s, zone, c, l.length - 2 + k, l) }));
    }
    s.command.forEach((c, i, l) => out.push({ c, s, zone: 'command', z: 30 + i, pose: poseFor(s, 'command', c, i, l) }));
    if (s.id !== t.you) s.hand.forEach((c, i, l) => out.push({ c, s, zone: 'hand', z: 60 + i, pose: poseFor(s, 'hand', c, i, l) }));
  }
  return out;
}

// A screen rectangle as a pose on the table (for cards leaving your hand).
function poseFromScreen(r, screenTurn = 0) {
  const p = toTable({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const w = Math.min(r.width, r.height * (CARD_W / CARD_H));
  return { ...p, a: screenTurn - cam.turn, s: w / (CARD_W * cam.zoom) };
}
// Where a card that wasn't on the table before comes from.
function startPose(id, now, t) {
  const hand = handEls.get(id);
  if (hand) return poseFromScreen(hand.getBoundingClientRect());
  const was = where.get(id);
  const seat = t.seats.find((s) => s.id === (was?.holder || now.s.id)) || now.s;
  if (was && was.zone !== 'library' && was.zone !== 'battlefield') {
    if (was.zone === 'hand') return poseFor(seat, 'hand', {}, was.index, { length: was.count });
    return pileWorld(seat.place, was.zone);
  }
  return pileWorld(seat.place, 'library');
}

const transitionFor = (a, b) => `${Math.min(1.15, 0.32 + Math.hypot(a.x - b.x, a.y - b.y) / 2600).toFixed(2)}s`;

// ---------- Mats ----------
function matFor(place) {
  if (mats.has(place)) return mats.get(place);
  const wells = ['library', 'graveyard', 'exile'].map((z) => well(z, PILE_SPOTS[z]));
  const n = el('div.mat', { dataset: { place } },
    el('div.mat-picture'),
    el('div.mat-stitch'),
    ...wells,
    well('command', COMMAND_SPOT),
    el('div.library-stack', { style: at(PILE_SPOTS.library) }, el('div.stack-top', {}, el('img', { alt: '' })), el('b.count')),
    el('div.mat-name'),
    el('div.open-seat', {}, 'Open seat'));
  const c = matCentre(place);
  n.style.transform = `translate(${c.x - MAT_W / 2}px, ${c.y - MAT_H / 2}px) rotate(${placeAngle(place)}rad)`;
  worldEl().append(n);
  mats.set(place, n);
  return n;
}
const at = (p) => ({ left: `${p.x + MAT_W / 2 - CARD_W / 2}px`, top: `${p.y + MAT_H / 2 - CARD_H / 2}px` });
const LABEL = { library: 'Library', graveyard: 'Graveyard', exile: 'Exile', command: 'Command' };
const well = (zone, p) => el(`div.well.well-${zone}`, { dataset: { zone }, style: at(p) }, el('span', {}, LABEL[zone]), el('b.count'));

function dressMat(place, seat) {
  const n = matFor(place);
  n.classList.toggle('empty', !seat);
  n.classList.toggle('mine', seat?.id === table().you);
  n.style.setProperty('--seat', seat?.color || '#6b6f78');
  const pic = n.querySelector('.mat-picture');
  const url = playmatUrl(seat);
  pic.style.backgroundImage = url ? `url("${url}")` : '';
  n.classList.toggle('has-picture', !!url);
  n.querySelector('.mat-name').textContent = seat ? seat.name : '';
  n.querySelector('.well-command').hidden = !seat?.commanders.length;
  const lib = n.querySelector('.library-stack');
  const count = seat?.count.library || 0;
  lib.hidden = !count;
  lib.style.setProperty('--depth', `${Math.min(14, Math.ceil(count / 7))}px`);
  lib.querySelector('b').textContent = count;
  const img = lib.querySelector('img');
  const back = cardBackUrl(seat);
  if (img.getAttribute('src') !== back) img.src = back;
  for (const z of ['graveyard', 'exile']) {
    const k = seat?.count[z] || 0;
    const b = n.querySelector(`.well-${z} b`);
    b.textContent = k > 1 ? k : '';
  }
}

// ---------- Drawing ----------
let tabletop = null;
export function draw() {
  const t = table();
  if (!t) return;
  const w = worldEl();
  if (!tabletop) {
    const { w: tw, h: th } = tableSize();
    tabletop = el('div.tabletop', { style: { width: `${tw}px`, height: `${th}px`, left: `${-tw / 2}px`, top: `${-th / 2}px` } });
    w.prepend(tabletop);
  }
  for (let p = 0; p < 4; p++) dressMat(p, t.seats.find((s) => s.place === p));

  // Cards on the table.
  const seen = new Set();
  for (const item of onTable(t)) {
    const { c, s, pose, z, zone } = item;
    seen.add(c.id);
    let n = cardEls.get(c.id);
    const fresh = !n;
    if (fresh) {
      n = makeCard(c.id);
      const start = startPose(c.id, item, t);
      n.style.transition = 'none';
      n.style.transform = poseCss(start);
      if (!handEls.has(c.id)) n.classList.add('down');
      w.append(n);
      cardEls.set(c.id, n);
      n.getBoundingClientRect();
      n.style.transition = '';
      n.style.setProperty('--t', transitionFor(start, pose));
      n._pose = start;
    } else if (n._pose) {
      n.style.setProperty('--t', transitionFor(n._pose, pose));
    }
    dressCard(n, c, { hidden: zone === 'hand' });
    n.dataset.zone = zone;
    n.dataset.holder = s.id;
    n.classList.toggle('tapped', !!c.tapped && zone === 'battlefield');
    n.classList.toggle('in-pile', zone === 'graveyard' || zone === 'exile');
    if (!held.has(c.id)) {
      n.style.zIndex = z;
      n.style.transform = poseCss(pose);
    }
    n._pose = pose;
    n.classList.toggle('arriving', !!c.from && Date.now() - c.at < 1500);
  }
  for (const [id, n] of cardEls) {
    if (seen.has(id)) continue;
    cardEls.delete(id);
    leave(n, id, t);
  }

  drawHand(t);
  handoff.clear();
  where = new Map();
  for (const s of t.seats) {
    for (const zone of ['battlefield', 'hand', 'graveyard', 'exile', 'command']) {
      s[zone].forEach((c, index) => where.set(c.id, { holder: s.id, place: s.place, zone, index, count: s[zone].length }));
    }
  }
  placePlates();
}

// A card that left the table glides to where it went, then goes.
function leave(n, id, t) {
  const now = find(id, t);
  if (now && now.seat.id === t.you && now.zone === 'hand') {
    // Your hand picks it up from right where it is.
    handoff.set(id, { rect: n.getBoundingClientRect(), a: n._pose?.a || 0, up: !n.classList.contains('down') });
    n.remove();
    return;
  }
  let to;
  if (now) to = pileWorld(now.seat.place, now.zone);
  else {
    const was = where.get(id);
    const seat = t.seats.find((s) => s.id === was?.holder) || t.seats.find((s) => s.id === n.dataset.owner);
    if (!seat) { n.remove(); return; }
    to = pileWorld(seat.place, 'library');
    n.classList.add('down');
  }
  n.style.zIndex = 15;
  n.style.transform = poseCss(to);
  n.classList.add('leaving');
  setTimeout(() => n.remove(), 600);
}

// ---------- Your hand ----------
export const handSize = () => {
  const w = Math.max(76, Math.min(150, innerHeight * 0.19, innerWidth * 0.16));
  return { w, h: (w * CARD_H) / CARD_W };
};
export function handPose(i, n) {
  const { w, h } = handSize();
  const room = Math.min(innerWidth * 0.74, 1100) - w;
  const step = n > 1 ? Math.min(w * 0.7, room / (n - 1)) : 0;
  const off = (i - (n - 1) / 2) * step;
  const norm = n > 1 ? off / Math.max(room / 2, 1) : 0;
  return {
    x: innerWidth / 2 + off - w / 2,
    y: innerHeight - handRoom() + Math.abs(norm) * Math.abs(norm) * 26,
    a: norm * 0.16,
    w, h,
  };
}
const handCss = (p) => `translate(${p.x}px, ${p.y}px) rotate(${p.a}rad)`;

function drawHand(t) {
  const mine = me();
  const box = $('#hand');
  const list = mine?.hand || [];
  const seen = new Set();
  list.forEach((c, i) => {
    seen.add(c.id);
    const p = handPose(i, list.length);
    let n = handEls.get(c.id);
    if (!n) {
      n = makeCard(c.id);
      n.classList.add('in-hand');
      n.style.transition = 'none';
      const from = handoff.get(c.id);
      handoff.delete(c.id);
      let start;
      if (from) {
        const r = from.rect;
        start = { x: r.left + r.width / 2 - p.w / 2, y: r.top + r.height / 2 - p.h / 2, a: from.a + cam.turn };
      } else {
        // Drawn: it comes off the top of your library face down.
        const lib = toScreen(pileWorld(mine.place, 'library'));
        start = { x: lib.x - p.w / 2, y: lib.y - p.h / 2, a: 0 };
      }
      n.style.width = `${p.w}px`;
      n.style.height = `${p.h}px`;
      n.style.transform = handCss(start) + ` scale(${Math.min(1.4, (CARD_W * cam.zoom) / p.w).toFixed(3)})`;
      if (!from?.up) n.classList.add('down');
      box.append(n);
      handEls.set(c.id, n);
      n.getBoundingClientRect();
      n.style.transition = '';
      n.style.setProperty('--t', '0.55s');
    }
    dressCard(n, c);
    n.dataset.zone = 'hand';
    n.dataset.holder = mine.id;
    n.dataset.index = i;
    n.style.width = `${p.w}px`;
    n.style.height = `${p.h}px`;
    if (!held.has(c.id)) {
      n.style.zIndex = 10 + i;
      n.style.transform = handCss(p);
    }
  });
  for (const [id, n] of handEls) {
    if (seen.has(id)) continue;
    handEls.delete(id);
    const now = find(id, t);
    if (now && cardEls.has(id)) { n.remove(); continue; } // the table took it over
    if (now && now.zone !== 'hand' && !['graveyard', 'exile', 'command'].includes(now.zone)) { n.remove(); continue; }
    // Gone to your library or out of view: drop it towards your library.
    const lib = toScreen(pileWorld(mine?.place ?? 0, now ? now.zone === 'library' ? 'library' : now.zone : 'library'));
    const p = handSize();
    n.classList.add('down', 'leaving');
    n.style.transform = `translate(${lib.x - p.w / 2}px, ${lib.y - p.h / 2}px) scale(${(CARD_W * cam.zoom) / p.w})`;
    setTimeout(() => n.remove(), 600);
  }
  box.classList.toggle('empty', !list.length);
}

// ---------- Name plates ----------
// Each other player has a plate at their edge of the table; when their
// side is off screen it waits at the edge of yours, pointing their way.
const plates = new Map();
export function placePlates() {
  const t = table();
  if (!t) return;
  const box = $('#plates');
  const w = innerWidth;
  const h = innerHeight;
  const seen = new Set();
  const waiting = [];
  for (const s of t.seats) {
    if (s.id === t.you) continue;
    seen.add(s.id);
    let n = plates.get(s.id);
    if (!n) {
      n = el('button.plate', { dataset: { seat: s.id }, type: 'button' },
        el('i.dot'), el('span.who'), el('b.life'), el('small.hand'));
      box.append(n);
      plates.set(s.id, n);
    }
    n.style.setProperty('--seat', s.color);
    n.querySelector('.who').textContent = s.name;
    n.querySelector('.life').textContent = s.life;
    n.querySelector('.hand').textContent = plural(s.count.hand, 'card');
    n.classList.toggle('offline', !s.online);
    n.classList.toggle('looking', view.mode === 'lean' && view.place === s.place);
    const anchor = toScreen(fromMat(s.place, { x: 0, y: MAT_H / 2 + 70 }));
    const mx = 130;
    const top = view.mode === 'lean' ? 104 : 74;
    const bottom = h - handRoom() - 40;
    let x = anchor.x;
    let y = anchor.y;
    const off = x < mx || x > w - mx || y < top || y > bottom;
    if (off) {
      // Out of view: it joins a row along the top of the screen, in the
      // order those players sit from left to right as you look.
      const mine = matCentre(me()?.place ?? 0);
      const theirs = matCentre(s.place);
      const d = rotate({ x: theirs.x - mine.x, y: theirs.y - mine.y }, cam.turn);
      waiting.push({ n, order: Math.atan2(d.x, -d.y) });
    } else {
      n.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
    }
    n.classList.toggle('pinned', off);
  }
  waiting.sort((a, b) => a.order - b.order);
  const gap = Math.min(170, (w - 160) / Math.max(1, waiting.length));
  const rowY = view.mode === 'lean' ? 104 : 40;
  waiting.forEach(({ n }, i) => {
    const x = w / 2 + (i - (waiting.length - 1) / 2) * gap;
    n.style.transform = `translate(${Math.round(x)}px, ${rowY}px) translate(-50%, -50%)`;
  });
  for (const [id, n] of plates) if (!seen.has(id)) { n.remove(); plates.delete(id); }
}

// ---------- Camera ----------
export function applyCamera() {
  const w = worldEl();
  if (!w) return;
  w.style.transform = `translate(${innerWidth / 2}px, ${innerHeight / 2}px) rotate(${cam.turn}rad) scale(${cam.zoom}) translate(${-cam.x}px, ${-cam.y}px)`;
  document.body.style.setProperty('--zoom', cam.zoom);
  placePlates();
}
onMove(applyCamera);

// Forget everything drawn (leaving a table).
export function clearScene() {
  for (const m of [cardEls, handEls, mats, plates]) { for (const n of m.values()) n.remove(); m.clear(); }
  tabletop?.remove();
  tabletop = null;
  where = new Map();
}

export { poseCss, handCss, rotate };
