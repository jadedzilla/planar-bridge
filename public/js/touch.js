// Fingers on the table. One finger on a card picks it up; let go to put it
// down, or throw it and it slides across the table to whoever it was thrown
// at. One finger on the bare table moves around it, two zoom. Holding a card
// still lifts it up to look at.

import { $ } from './util.js';
import { act, table, me, seatOf } from './model.js';
import { cam, toTable, dirToTable, nudge, zoomAt, handRoom } from './camera.js';
import { CARD_W, toMat, onMat, pileAt, matToSpot, throwAt, matCentre } from './world.js';
import { held, cardEl, isMine, poseCss, handPose, handSize, view } from './scene.js';
import { inspect, libraryRing } from './inspect.js';
import { openPile } from './panels.js';
import { toggleTable, freeLook } from './views.js';

const LONG_PRESS = 430;
const fingers = new Map(); // pointerId -> { x, y }
let g = null; // the gesture under way
let lastEmptyTap = 0;

export function startTouch() {
  const stage = $('#game');
  stage.addEventListener('pointerdown', down);
  addEventListener('pointermove', move, { passive: false });
  addEventListener('pointerup', up);
  addEventListener('pointercancel', cancel);
  stage.addEventListener('wheel', wheel, { passive: false });
  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const c = e.target.closest('.card');
    if (c && !c.classList.contains('down') || c?.classList.contains('peek')) inspect(c.dataset.id);
  });
}

const handTop = () => innerHeight - handRoom();
const overHand = (y) => y > handTop() - 8;

function down(e) {
  if (e.target.closest('.plate, #hud, #overlay')) return;
  if (e.button > 0) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 2 && g && !g.card) { startPinch(); return; }
  if (g) return;
  const card = e.target.closest('.card:not(.leaving)');
  const lib = e.target.closest('.library-stack');
  const well = e.target.closest('.well');
  g = {
    id: e.pointerId,
    x0: e.clientX,
    y0: e.clientY,
    t0: performance.now(),
    trail: [{ x: e.clientX, y: e.clientY, t: performance.now() }],
    moved: false,
  };
  if (card) g.card = card.dataset.id;
  else if (lib) g.library = lib.closest('.mat').dataset.place;
  else if (well) g.pile = { place: Number(well.closest('.mat').dataset.place), zone: well.dataset.zone };
  else g.empty = true;
  g.timer = setTimeout(longPress, LONG_PRESS);
}

function longPress() {
  if (!g || g.moved) return;
  const it = g;
  g = null;
  fingers.clear();
  if (it.card) {
    const n = cardEl(it.card);
    if (n && (!n.classList.contains('down') || n.classList.contains('peek'))) inspect(it.card);
  } else if (it.library !== undefined) {
    if (mySeatAt(Number(it.library))) libraryRing();
  }
}

const mySeatAt = (place) => me()?.place === place;
const seatAt = (place) => table()?.seats.find((s) => s.place === place) || null;

function move(e) {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!g) return;
  if (g.pinch) { pinchMove(); return; }
  if (e.pointerId !== g.id) return;
  e.preventDefault();
  const now = performance.now();
  g.trail.push({ x: e.clientX, y: e.clientY, t: now });
  while (g.trail.length > 2 && now - g.trail[0].t > 120) g.trail.shift();
  const dist = Math.hypot(e.clientX - g.x0, e.clientY - g.y0);
  if (!g.moved && dist < (e.pointerType === 'mouse' ? 4 : 9)) return;
  if (!g.moved) {
    g.moved = true;
    clearTimeout(g.timer);
    if (g.card && !pickUp(g.card)) { g.card = null; g.empty = true; }
    if (g.library !== undefined) {
      // Pulling the top card off your own library.
      if (!mySeatAt(Number(g.library))) { g.library = undefined; g.empty = true; }
    }
    if (g.pile) { g.pile = null; g.empty = true; }
    if (g.empty) freeLook();
  }
  if (g.card) dragCard(e.clientX, e.clientY);
  else if (g.library !== undefined) dragLibrary(e.clientX, e.clientY);
  else if (g.empty) {
    const last = g.last || { x: g.x0, y: g.y0 };
    nudge(e.clientX - last.x, e.clientY - last.y);
    g.last = { x: e.clientX, y: e.clientY };
  }
}

// ---------- Carrying a card ----------
function pickUp(id) {
  const n = cardEl(id);
  if (!n) return false;
  const zone = n.dataset.zone;
  const holder = seatOf(n.dataset.holder);
  // Other players' hands stay in their hands.
  if (zone === 'hand' && n.dataset.holder !== table().you) return false;
  g.zone = zone;
  g.fromHand = isMine(id);
  held.add(id);
  n.classList.add('lifted');
  n.style.zIndex = 5000;
  if (g.fromHand) {
    const r = n.getBoundingClientRect();
    g.grab = { x: g.x0 - r.left - r.width / 2, y: g.y0 - r.top - r.height / 2 };
  } else {
    const p = toTable({ x: g.x0, y: g.y0 });
    g.grab = { x: n._pose.x - p.x, y: n._pose.y - p.y };
    g.angle = n._pose.a;
  }
  g.holder = holder;
  return true;
}

function dragCard(x, y) {
  const n = cardEl(g.card);
  if (!n) return;
  if (g.fromHand) {
    const { w, h } = handSize();
    const k = Math.min(1, Math.max(0, (handTop() - y) / 90));
    const s = 1 + ((CARD_W * cam.zoom) / w - 1) * k;
    n.style.transform = `translate(${x - g.grab.x - w / 2}px, ${y - g.grab.y - h / 2}px) scale(${s.toFixed(3)})`;
  } else {
    const p = toTable({ x, y });
    n.style.transform = poseCss({ x: p.x + g.grab.x, y: p.y + g.grab.y, a: g.angle, s: 1.06 });
  }
  $('#hand').classList.toggle('drop-here', overHand(y) && !g.fromHand);
}

function dragLibrary(x, y) {
  // A plain ghost of the top card follows the finger.
  let ghost = $('#library-ghost');
  if (!ghost) {
    ghost = document.createElement('div');
    ghost.id = 'library-ghost';
    ghost.className = 'card down lifted ghost';
    const back = document.querySelector(`.mat[data-place="${g.library}"] .library-stack img`);
    ghost.innerHTML = `<div class="flip"><div class="face back"><img alt="" src="${back?.src || ''}"></div></div>`;
    document.body.append(ghost);
  }
  const w = CARD_W * cam.zoom;
  ghost.style.width = `${w}px`;
  ghost.style.height = `${w * 1.4}px`;
  ghost.style.transform = `translate(${x - w / 2}px, ${y - w * 0.7}px)`;
  $('#hand').classList.toggle('drop-here', overHand(y));
}

// Where a card let go at screen point (x, y) should go.
function landing(x, y, centre) {
  const t = table();
  if (overHand(y)) {
    const n = me().hand.length;
    let index = n;
    for (let i = 0; i < n; i++) {
      const p = handPose(i, n);
      if (x < p.x + p.w / 2) { index = i; break; }
    }
    return { to: t.you, zone: 'hand', index };
  }
  const finger = toTable({ x, y });
  for (const s of t.seats) {
    const local = toMat(s.place, centre);
    // Piles go by where your finger lets go; the battlefield by where the card lies.
    const pile = pileAt(toMat(s.place, finger), s.commanders.length > 0) || (onMat(local, 40) && pileAt(local, s.commanders.length > 0));
    if (pile) return { to: s.id, zone: pile };
    if (!onMat(local, 40)) continue;
    const spot = matToSpot(local);
    return { to: s.id, zone: 'battlefield', x: spot.x, y: spot.y };
  }
  return null;
}

// A quick throw: how fast and which way the finger was going as it let go.
// A finger that rested before letting go put the card down instead.
function throwOf(trail, x, y) {
  const now = performance.now();
  const recent = [...trail, { x, y, t: now }].filter((p) => now - p.t <= 110);
  if (recent.length < 2) return null;
  const a = recent[0];
  const dt = Math.max(16, now - a.t);
  const v = { x: (x - a.x) / dt, y: (y - a.y) / dt };
  return Math.hypot(v.x, v.y) > 0.85 ? v : null;
}

function letGo(x, y) {
  const id = g.card;
  const n = cardEl(id);
  held.delete(id);
  n?.classList.remove('lifted');
  $('#hand').classList.remove('drop-here');
  const centre = g.fromHand
    ? toTable({ x: x - g.grab.x, y: y - g.grab.y })
    : (() => { const p = toTable({ x, y }); return { x: p.x + g.grab.x, y: p.y + g.grab.y }; })();
  const t = table();
  const v = throwOf(g.trail, x, y);
  if (v && !overHand(y)) {
    // Thrown: it goes to whoever sits most nearly the way it was thrown.
    const dir = dirToTable(v);
    const heading = Math.atan2(dir.y, dir.x);
    let best = null;
    for (const s of t.seats) {
      if (s.id === t.you) continue;
      // Compare with the way their mat lies from yours.
      const c = matCentre(s.place);
      const m = matCentre(me().place);
      let off = Math.abs(Math.atan2(c.y - m.y, c.x - m.x) - heading);
      if (off > Math.PI) off = Math.PI * 2 - off;
      if (off < 0.9 && (!best || off < best.off)) best = { s, off };
    }
    if (best) {
      // Land where its path crosses their mat, or else on the edge facing you.
      const mine = matCentre(me().place);
      const theirs = matCentre(best.s.place);
      const hit = throwAt(centre, dir, [best.s.place]) || throwAt(mine, { x: theirs.x - mine.x, y: theirs.y - mine.y }, [best.s.place]);
      const spot = hit ? matToSpot(hit.at) : {};
      act({ type: 'move', card: id, to: best.s.id, zone: 'battlefield', ...spot });
      return;
    }
  }
  const where = landing(x, y, centre);
  if (where && !(where.zone === 'hand' && g.zone === 'hand')) {
    act({ type: 'move', card: id, ...where });
    return;
  }
  if (where?.zone === 'hand' && g.zone === 'hand') {
    // Reordering your hand.
    act({ type: 'move', card: id, to: t.you, zone: 'hand', index: where.index });
    return;
  }
  // Nowhere to put it: it goes back.
  import('./scene.js').then((s) => s.draw());
}

function letGoLibrary(x, y) {
  $('#library-ghost')?.remove();
  $('#hand').classList.remove('drop-here');
  const where = landing(x, y, toTable({ x, y }));
  if (!where || where.zone === 'library') return;
  act({ type: 'move', card: 'TOP_OF_LIBRARY', ...where });
}

function up(e) {
  if (!fingers.has(e.pointerId)) return;
  fingers.delete(e.pointerId);
  if (!g) return;
  if (g.pinch) {
    if (fingers.size < 2) g = null;
    return;
  }
  if (e.pointerId !== g.id) return;
  clearTimeout(g.timer);
  const it = g;
  g = null;
  if (it.moved) {
    if (it.card) { g = it; letGo(e.clientX, e.clientY); g = null; }
    else if (it.library !== undefined) letGoLibrary(e.clientX, e.clientY);
    return;
  }
  tap(it);
}

function cancel(e) {
  fingers.delete(e.pointerId);
  if (!g || e.pointerId !== g.id) return;
  clearTimeout(g.timer);
  if (g.card) { held.delete(g.card); cardEl(g.card)?.classList.remove('lifted'); import('./scene.js').then((s) => s.draw()); }
  $('#library-ghost')?.remove();
  g = null;
}

function tap(it) {
  if (it.card) {
    const n = cardEl(it.card);
    if (!n) return;
    const zone = n.dataset.zone;
    if (zone === 'battlefield') act({ type: 'tap', card: it.card });
    else if (zone === 'hand' && isMine(it.card)) inspect(it.card);
    else if (zone === 'command') inspect(it.card);
    else if (zone === 'graveyard' || zone === 'exile') openPile(n.dataset.holder, zone);
    return;
  }
  if (it.library !== undefined) {
    if (mySeatAt(Number(it.library))) act({ type: 'draw', n: 1 });
    return;
  }
  if (it.pile) {
    const s = seatAt(it.pile.place);
    if (s && it.pile.zone !== 'library') openPile(s.id, it.pile.zone);
    return;
  }
  // Double tap on the bare table: whole table, or back to your seat.
  const now = performance.now();
  if (now - lastEmptyTap < 320) { lastEmptyTap = 0; toggleTable(); } else lastEmptyTap = now;
}

// ---------- Two fingers ----------
function startPinch() {
  clearTimeout(g.timer);
  const [a, b] = [...fingers.values()];
  g = { pinch: true, mid: mid(a, b), span: Math.hypot(a.x - b.x, a.y - b.y) };
  freeLook();
}
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
function pinchMove() {
  const [a, b] = [...fingers.values()];
  if (!b) return;
  const m = mid(a, b);
  const span = Math.hypot(a.x - b.x, a.y - b.y);
  nudge(m.x - g.mid.x, m.y - g.mid.y);
  if (g.span > 10) zoomAt(m, span / g.span);
  g.mid = m;
  g.span = span;
}

function wheel(e) {
  e.preventDefault();
  freeLook();
  if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) zoomAt({ x: e.clientX, y: e.clientY }, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
  else nudge(-e.deltaX, 0);
}

export { view };
