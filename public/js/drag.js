// Picking cards up. A press on a card either taps it, opens its menu (long
// press), or lifts it: the carried card leans with its momentum, grows to the
// size of whatever it's over, and on release lands there, or, if it was
// flicked toward an edge, slides across the table to that player.

import { app, me, findCard, playerAtRel } from './state.js';
import { act, moveCard, handoff, layoutHand, handIndexAt, render } from './game.js';
import { cardEls, zoomOf } from './cards.js';
import { battlefieldSpot } from './mat.js';
import { openCardMenu, openLibraryMenu, openPileSheet } from './menus.js';
import { setFocus } from './views.js';
import { send } from './net.js';
import { $, clamp, reduceMotion } from './util.js';

const LONG_PRESS_MS = 460;
const LIFT = 1.14;
const TILT_MAX = 18;
const FLICK_SPEED = 0.9; // px per ms over the last tenth of a second

let press = null;

export function initDrag() {
  const table = $('#game');
  table.addEventListener('pointerdown', onDown);
  addEventListener('pointermove', onMove, { passive: false });
  addEventListener('pointerup', onUp);
  addEventListener('pointercancel', () => cancel());
  table.addEventListener('contextmenu', (e) => { if (e.target.closest('.card, .pile')) e.preventDefault(); });
  // Desktop: double-click a library to draw is natural; single click already draws.
}

// What a press on this element would pick up.
function sourceOf(target) {
  const cardEl = target.closest('.card');
  if (cardEl && cardEls.get(cardEl.dataset.id) === cardEl) {
    const hit = findCard(cardEl.dataset.id);
    if (hit) return { kind: 'card', el: cardEl, id: hit.card.id, zone: hit.zone, holder: hit.player.id, card: hit.card };
  }
  const lib = target.closest('.pile.library');
  if (lib) {
    const owner = lib.closest('.mat')?.dataset.player;
    return { kind: 'library', el: lib.querySelector('.stack'), id: 'LIBRARY_TOP', zone: 'library', holder: owner, mine: owner === app.s.you };
  }
  return null;
}

function onDown(e) {
  if (e.button > 0 || press || !app.s) return;
  const edge = e.target.closest('.edge[data-player]');
  if (edge) {
    press = { kind: 'edge', edge, x: e.clientX, y: e.clientY, pointer: e.pointerId };
    return;
  }
  const src = sourceOf(e.target);
  if (!src) return;
  if (src.kind === 'library' && (!src.mine || !me().counts.library)) {
    if (src.mine) return;
    press = { kind: 'other-library', x: e.clientX, y: e.clientY, pointer: e.pointerId };
    return;
  }
  e.preventDefault();
  press = { ...src, x: e.clientX, y: e.clientY, pointer: e.pointerId, t: performance.now(), samples: [] };
  press.timer = setTimeout(() => {
    if (!press || press.ghost) return;
    const p = press;
    press = null;
    if (navigator.vibrate) navigator.vibrate(8);
    if (p.kind === 'library') openLibraryMenu();
    else openCardMenu(p.id);
  }, LONG_PRESS_MS);
}

function onMove(e) {
  if (!press || e.pointerId !== press.pointer) return;
  const far = Math.hypot(e.clientX - press.x, e.clientY - press.y) > (e.pointerType === 'mouse' ? 4 : 9);
  if (press.kind === 'edge' || press.kind === 'other-library') {
    if (far) press = null;
    return;
  }
  if (!press.ghost) {
    if (!far) return;
    clearTimeout(press.timer);
    if (!lift(press, e)) { press = null; return; }
  }
  e.preventDefault();
  const d = press;
  d.px = e.clientX;
  d.py = e.clientY;
  d.samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
  while (d.samples.length > 2 && performance.now() - d.samples[0].t > 110) d.samples.shift();
  const t = targetAt(d.px, d.py);
  highlight(t);
  d.target = t;
  // Over the hand, the cards part to make room.
  if (t?.zone === 'hand') layoutHand(handIndexAt(d.px));
  else if (d.parted !== false) layoutHand(-1);
  d.parted = t?.zone === 'hand';
}

function onUp(e) {
  if (!press || e.pointerId !== press.pointer) return;
  const d = press;
  press = null;
  clearTimeout(d.timer);
  if (d.kind === 'edge') return setFocus(d.edge.dataset.player);
  if (d.kind === 'other-library') return;
  if (!d.ghost) return tap(d);
  // Speed is measured over the last tenth of a second, up to the release:
  // a card brought to rest before letting go is a drop, not a flick.
  const now = performance.now();
  d.samples.push({ x: e.clientX, y: e.clientY, t: now });
  d.samples = d.samples.filter((s) => now - s.t <= 110);
  drop(d);
}

function cancel() {
  if (!press) return;
  const d = press;
  press = null;
  clearTimeout(d.timer);
  if (d.ghost) returnGhost(d);
}

// ---------- Tap ----------
function tap(d) {
  if (d.kind === 'library') return act({ type: 'draw', n: 1 });
  if (d.zone === 'battlefield') {
    // Turn sideways (or back), straight away on this screen.
    return act({ type: 'tap', cardId: d.id }, () => { const hit = findCard(d.id); if (hit) hit.card.tapped = !hit.card.tapped; });
  }
  if (d.zone === 'hand') return openCardMenu(d.id);
  return openPileSheet(d.holder, d.zone);
}

// ---------- Lifting ----------
function lift(d, e) {
  const src = d.el;
  if (!src) return false;
  const r = src.getBoundingClientRect();
  let ghost;
  if (d.kind === 'library') {
    // The top card of the library, face down.
    ghost = document.createElement('div');
    ghost.className = 'card flipped';
    ghost.innerHTML = '<div class="card-turn"><div class="card-flip"><div class="face front"></div><div class="face back card-back"><img alt=""></div></div></div>';
    const img = ghost.querySelector('.back img');
    img.onerror = () => img.classList.add('broken');
    img.src = src.style.getPropertyValue('--card-back').replace(/^url\("?|"?\)$/g, '');
    d.w = r.width;
  } else {
    ghost = src.cloneNode(true);
    ghost.getAnimations?.().forEach((a) => a.cancel());
    d.w = src.offsetWidth * zoomOf(src);
    src.classList.add('lifted');
  }
  ghost.classList.add('drag-ghost');
  ghost.classList.remove('lifted');
  ghost.removeAttribute('data-id');
  ghost.style.cssText = '';
  ghost.style.setProperty('--sleeve', src.style.getPropertyValue('--sleeve'));
  // A tapped card straightens out as it's picked up.
  ghost.classList.remove('tapped');
  document.body.append(ghost);
  d.ghost = ghost;
  handoff.carrying = d.id;
  d.size = d.w;
  // Where the card was grabbed, as a fraction of its size.
  const box = d.kind === 'library' ? r : src.getBoundingClientRect();
  d.grab = { x: clamp((d.x - box.left) / box.width, 0, 1), y: clamp((d.y - box.top) / box.height, 0, 1) };
  if (src.classList.contains('tapped')) d.grab = { x: 0.5, y: 0.5 };
  d.px = e.clientX;
  d.py = e.clientY;
  d.tilt = { x: 0, y: 0 };
  d.vx = 0;
  d.vy = 0;
  d.last = { x: d.px, y: d.py, t: performance.now() };
  d.samples.push({ x: d.px, y: d.py, t: performance.now() });
  if (d.zone === 'hand') layoutHand(-1);
  frame(d);
  return true;
}

// The card size of whatever is under the finger.
function cardWidthAt(t, d) {
  if (!t) return d.w;
  if (t.zone === 'hand') return parseFloat(getComputedStyle($('#hand')).getPropertyValue('--hcw')) || d.w;
  if (t.mat) return (parseFloat(getComputedStyle(t.mat).getPropertyValue('--cw')) || d.w) * zoomOf(t.mat.querySelector('.bf'));
  if (t.edge) return d.w * 0.7;
  return d.w;
}

// Each frame: follow the finger, ease to the right size, lean with momentum.
function frame(d) {
  if (!d.ghost || d.done) return;
  const now = performance.now();
  const dt = Math.max(1, now - d.last.t);
  const vx = (d.px - d.last.x) / dt, vy = (d.py - d.last.y) / dt;
  d.vx += (vx - d.vx) * 0.3;
  d.vy += (vy - d.vy) * 0.3;
  d.last = { x: d.px, y: d.py, t: now };
  const want = cardWidthAt(d.target, d);
  d.size += (want - d.size) * 0.22;
  const tiltX = clamp(-d.vy * 9, -TILT_MAX, TILT_MAX);
  const tiltY = clamp(d.vx * 9, -TILT_MAX, TILT_MAX);
  d.tilt.x += (tiltX - d.tilt.x) * 0.18;
  d.tilt.y += (tiltY - d.tilt.y) * 0.18;
  paint(d);
  requestAnimationFrame(() => frame(d));
}

function paint(d) {
  const w = d.size, h = w * 88 / 63;
  const g = d.ghost;
  g.style.width = w + 'px';
  g.style.height = h + 'px';
  g.style.setProperty('--cw', w + 'px');
  const x = d.px - d.grab.x * w, y = d.py - d.grab.y * h;
  const still = reduceMotion.matches;
  g.style.transformOrigin = `${d.grab.x * 100}% ${d.grab.y * 100}%`;
  g.style.transform = `translate(${x}px, ${y}px) perspective(900px) rotateX(${still ? 0 : d.tilt.x}deg) rotateY(${still ? 0 : d.tilt.y}deg) rotate(2deg) scale(${LIFT})`;
}

// ---------- Where it would land ----------
function targetAt(x, y) {
  const els = document.elementsFromPoint(x, y);
  for (const el of els) {
    if (el.closest('.drag-ghost')) continue;
    if (el.closest('#sheetWrap:not([hidden])')) return null;
    const edge = el.closest('.edge[data-player]');
    if (edge) return { edge, player: edge.dataset.player, el: edge };
    const bar = el.closest('#handBar');
    if (bar) return { zone: 'hand', player: app.s.you, el: bar };
    const drop = el.closest('[data-drop]');
    if (drop) {
      const mat = drop.closest('.mat');
      if (!mat) continue;
      if (drop.hidden) continue;
      return { zone: drop.dataset.drop, player: mat.dataset.player, mat, el: drop };
    }
  }
  return null;
}

let lit = null;
function highlight(t) {
  const el = t?.el || null;
  if (el === lit) return;
  lit?.classList.remove('drop-hover');
  el?.classList.add('drop-hover');
  lit = el;
}

// ---------- Letting go ----------
function allowed(d, t) {
  if (!t) return false;
  if (t.zone === 'command' || d.zone === 'command') {
    if (!d.card?.commander) return false;
    if (t.zone === 'command' && t.player !== d.card.owner) return false;
  }
  if (d.kind === 'library' && t.zone === 'library' && t.player === app.s.you) return false;
  return true;
}

function drop(d) {
  d.done = true;
  handoff.carrying = null;
  highlight(null);
  layoutHand(-1);
  if (tryFlick(d)) return;
  const t = d.target;
  if (!allowed(d, t)) return returnGhost(d);
  const ghostRect = d.ghost.getBoundingClientRect();

  if (t.edge) {
    handoff.thrown.add(d.id);
    throwGhost(d, t.el.getBoundingClientRect());
    return moveCard(d.id, t.player, 'battlefield');
  }

  const opts = {};
  if (t.zone === 'battlefield') {
    const w = cardWidthAt(t, d), h = w * 88 / 63;
    Object.assign(opts, battlefieldSpot(t.mat, d.px - d.grab.x * w, d.py - d.grab.y * h));
    // Off the top of the library, a card comes down face up.
  } else if (t.zone === 'hand') {
    opts.index = handIndexAt(d.px);
  }
  if (d.kind === 'library') {
    // We don't know which card it is yet: leave the ghost where it was dropped
    // until the server says, then the real card takes its place.
    handoff.libraryDrop = { rect: ghostRect, ghost: d.ghost };
    d.ghost.style.transition = 'opacity .3s';
    setTimeout(() => { if (d.ghost.isConnected) { d.ghost.remove(); if (handoff.libraryDrop?.ghost === d.ghost) handoff.libraryDrop = null; } }, 2500);
    return moveCard('LIBRARY_TOP', t.player, t.zone, opts);
  }
  handoff.dropRects.set(d.id, ghostRect);
  d.ghost.remove();
  const sameSpot = t.zone === d.zone && t.player === d.holder && t.zone !== 'battlefield' && t.zone !== 'hand';
  if (sameSpot) { d.el.classList.remove('lifted'); render(); return; }
  moveCard(d.id, t.player, t.zone, opts);
}

// A quick flick toward an edge sends the card to the player sitting there.
function tryFlick(d) {
  if (app.tableView || app.focus) return false;
  const s = d.samples;
  if (s.length < 2) return false;
  const a = s[0], b = s[s.length - 1];
  const dt = Math.max(1, b.t - a.t);
  const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
  if (Math.hypot(vx, vy) < FLICK_SPEED) return false;
  // Which edge would the card fly out of?
  const W = innerWidth, H = innerHeight;
  const tx = vx > 0 ? (W - b.x) / vx : vx < 0 ? -b.x / vx : Infinity;
  const ty = vy < 0 ? -b.y / vy : Infinity;
  const tb = vy > 0 ? (H - b.y) / vy : Infinity;
  const first = Math.min(tx, ty, tb);
  if (first === tb) return false; // toward yourself: just a fast drag
  const rel = first === ty ? 2 : vx < 0 ? 1 : 3;
  const to = playerAtRel(rel);
  if (!to) return false;
  if (d.zone === 'command') return false;
  handoff.thrown.add(d.id);
  throwGhost(d, null, vx, vy);
  moveCard(d.id, to.id, 'battlefield');
  return true;
}

function throwGhost(d, rect, vx = 0, vy = 0) {
  const g = d.ghost;
  const from = g.style.transform;
  let to;
  if (rect) {
    const w = d.size * 0.7;
    const x = rect.left + rect.width / 2 - w * d.grab.x, y = rect.top + rect.height / 2 - w * 88 / 63 * d.grab.y;
    to = `translate(${x}px, ${y}px) perspective(900px) rotate(${(Math.random() - 0.5) * 20}deg) scale(.7)`;
  } else {
    const k = 420;
    to = `translate(${d.px - d.grab.x * d.size + vx * k}px, ${d.py - d.grab.y * d.size * 88 / 63 + vy * k}px) perspective(900px) rotate(${vx * 14}deg) scale(${LIFT})`;
  }
  const anim = g.animate([{ transform: from, opacity: 1 }, { transform: to, opacity: rect ? 0 : 0.6 }], { duration: rect ? 380 : 420, easing: 'cubic-bezier(.2,.6,.3,1)', fill: 'forwards' });
  anim.onfinish = () => g.remove();
}

function returnGhost(d) {
  d.done = true;
  handoff.carrying = null;
  highlight(null);
  layoutHand(-1);
  const g = d.ghost;
  if (d.kind === 'library' || !d.el.isConnected) { g.remove(); d.el?.classList.remove('lifted'); return; }
  handoff.dropRects.set(d.id, g.getBoundingClientRect());
  g.remove();
  render();
}

export function carrying() {
  return !!press?.ghost;
}

export { send };
