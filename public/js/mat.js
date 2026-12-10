// A playmat: stitched cloth, a battlefield, and the card-sized spots for the
// library, graveyard, exile and command zone. One element per player, reused
// wherever that mat is shown (full screen, opened from an edge, table view).

import { app, picUrl } from './state.js';
import { cardElement, paintCard, backOf } from './cards.js';
import { reduceMotion } from './util.js';

const mats = new Map();
const SVG = 'http://www.w3.org/2000/svg';

export function matFor(p) {
  let mat = mats.get(p.id);
  if (!mat) {
    mat = createMat(p);
    mats.set(p.id, mat);
  }
  return mat;
}
export function forgetMats(keep) {
  for (const [id, mat] of mats) if (!keep.has(id)) { mat.remove(); mats.delete(id); }
}
export const allMats = () => [...mats.values()];

function createMat(p) {
  const mat = document.createElement('div');
  mat.className = 'mat';
  mat.dataset.player = p.id;
  mat.innerHTML = `
    <div class="cloth">
      <div class="cloth-art"></div>
      <div class="cloth-weave"></div>
      <svg class="binding" aria-hidden="true">
        <rect class="tape"></rect><rect class="stitch outer"></rect><rect class="groove"></rect><rect class="stitch inner"></rect>
      </svg>
    </div>
    <div class="bf" data-drop="battlefield"><span class="bf-hint"></span></div>
    <div class="pile command" data-drop="command" hidden><div class="slot"></div><span class="lbl">Command</span><b class="count" hidden></b></div>
    <div class="piles">
      <div class="pile library" data-drop="library"><div class="slot"><div class="stack"></div></div><span class="lbl">Library</span><b class="count"></b></div>
      <div class="pile graveyard" data-drop="graveyard"><div class="slot"></div><span class="lbl">Graveyard</span><b class="count" hidden></b></div>
      <div class="pile exile" data-drop="exile"><div class="slot"></div><span class="lbl">Exile</span><b class="count" hidden></b></div>
    </div>`;
  new ResizeObserver(() => sizeMat(mat)).observe(mat);
  return mat;
}

// Card size follows the mat, so a mat looks the same however it's shown.
function sizeMat(mat) {
  const w = mat.offsetWidth, h = mat.offsetHeight;
  if (!w || !h) return;
  const portrait = h > w * 1.15;
  const cw = Math.round(Math.max(30, Math.min(132, portrait ? Math.min(w * 0.15, h * 0.085) : Math.min(w * 0.085, h * 0.145))));
  mat.style.setProperty('--cw', cw + 'px');
  mat.classList.toggle('portrait', portrait);
  mat.classList.toggle('small', cw < 60);
  // The binding: tape round the edge, a row of stitches on its outer edge and
  // another down in the groove where the cloth starts.
  const svg = mat.querySelector('.binding');
  const cloth = mat.querySelector('.cloth');
  const cwid = cloth.offsetWidth, chei = cloth.offsetHeight;
  const tape = cw < 60 ? 9 : 12;
  const radius = parseFloat(getComputedStyle(cloth).borderTopLeftRadius) || 18;
  svg.setAttribute('viewBox', `0 0 ${cwid} ${chei}`);
  const ring = (el, inset, r) => {
    el.setAttribute('x', inset);
    el.setAttribute('y', inset);
    el.setAttribute('width', Math.max(0, cwid - inset * 2));
    el.setAttribute('height', Math.max(0, chei - inset * 2));
    el.setAttribute('rx', Math.max(0, r));
  };
  ring(svg.querySelector('.tape'), tape / 2, radius - tape / 2);
  ring(svg.querySelector('.stitch.outer'), 3.2, radius - 3.2);
  ring(svg.querySelector('.groove'), tape, radius - tape);
  ring(svg.querySelector('.stitch.inner'), tape - 2.6, radius - tape + 2.6);
  svg.querySelector('.tape').setAttribute('stroke-width', tape);
}

function setStack(stack, n, ownerId) {
  const depth = Math.min(10, Math.ceil(n / 6));
  stack.style.setProperty('--depth', depth);
  stack.style.setProperty('--card-back', `url("${backOf(ownerId)}")`);
  stack.hidden = n === 0;
}

// Fills a mat in from a player's view. `used` collects the ids of every card shown.
export function renderMat(mat, p, used) {
  const mine = p.id === app.s.you;
  mat.classList.toggle('mine', mine);
  mat.style.setProperty('--seat', p.color);
  const art = mat.querySelector('.cloth-art');
  const matSrc = p.mat ? `url("${picUrl(p.id, 'mat', p.mat)}")` : '';
  if (art.dataset.src !== matSrc) {
    art.dataset.src = matSrc;
    art.style.backgroundImage = matSrc;
    mat.classList.toggle('has-art', !!matSrc);
  }
  mat.querySelector('.bf-hint').textContent = mine ? '' : `${p.name}'s battlefield`;

  // Battlefield: array order is drawing order, so the last card is on top.
  const bf = mat.querySelector('.bf');
  let prev = bf.querySelector('.bf-hint');
  for (const c of p.zones.battlefield) {
    const el = paintCard(cardElement(c.id), c, 'battlefield');
    el.style.setProperty('--x', c.x);
    el.style.setProperty('--y', c.y);
    if (prev.nextElementSibling !== el) prev.after(el);
    prev = el;
    used.add(c.id);
  }

  // Piles show their top card (the last in the list) on a stack as thick as the pile.
  for (const zone of ['graveyard', 'exile', 'command']) {
    const pile = mat.querySelector(`.pile.${zone}`);
    const list = p.zones[zone];
    const slot = pile.querySelector('.slot');
    const shown = zone === 'command' ? list.slice(-2) : list.slice(-1);
    slot.style.setProperty('--depth', Math.min(8, Math.ceil(list.length / 4)));
    slot.classList.toggle('filled', list.length > 0);
    const want = shown.map((c, i) => {
      const el = paintCard(cardElement(c.id), c, zone);
      el.style.setProperty('--i', shown.length - 1 - i);
      used.add(c.id);
      return el;
    });
    const have = [...slot.children];
    if (have.length !== want.length || have.some((el, i) => el !== want[i])) slot.replaceChildren(...want);
    const count = pile.querySelector('.count');
    count.hidden = list.length < 2;
    count.textContent = list.length;
    if (zone === 'command') pile.hidden = !p.commanders.length;
  }

  const lib = mat.querySelector('.pile.library');
  setStack(lib.querySelector('.stack'), p.counts.library, p.id);
  lib.querySelector('.count').textContent = p.counts.library;
  lib.classList.toggle('empty', !p.counts.library);
  // Every device plays the riffle when someone shuffles.
  const shuffles = Number(mat.dataset.shuffles || -1);
  if (shuffles >= 0 && p.shuffles > shuffles && !reduceMotion.matches) riffle(lib.querySelector('.slot'));
  mat.dataset.shuffles = p.shuffles;
}

function riffle(slot) {
  const stack = slot.querySelector('.stack');
  if (stack.hidden) return;
  for (const [i, side] of [[0, -1], [1, 1], [2, -1], [3, 1]]) {
    const half = document.createElement('div');
    half.className = 'riffle-half';
    half.style.setProperty('--card-back', stack.style.getPropertyValue('--card-back'));
    slot.append(half);
    const a = half.animate([
      { transform: 'translate(0,0) rotate(0deg)' },
      { transform: `translate(${side * 46}%, -6%) rotate(${side * 9}deg)`, offset: 0.45 },
      { transform: 'translate(0,0) rotate(0deg)' },
    ], { duration: 520, delay: i * 90, easing: 'cubic-bezier(.4,0,.3,1)' });
    a.onfinish = a.oncancel = () => half.remove();
  }
}

// Battlefield position (0..1 on each axis) for a card whose top-left corner
// is at screen point (x, y) on this mat.
export function battlefieldSpot(mat, x, y) {
  const bf = mat.querySelector('.bf');
  const r = bf.getBoundingClientRect();
  const k = r.width / bf.offsetWidth || 1;
  const cw = parseFloat(getComputedStyle(mat).getPropertyValue('--cw')) || 80;
  const free = { w: bf.offsetWidth - cw, h: bf.offsetHeight - cw * 88 / 63 };
  return {
    x: Math.min(1, Math.max(0, (x - r.left) / k / Math.max(1, free.w))),
    y: Math.min(1, Math.max(0, (y - r.top) / k / Math.max(1, free.h))),
  };
}

export const libraryRect = (playerId) => {
  const mat = mats.get(playerId);
  const slot = mat?.isConnected && mat.querySelector('.pile.library .slot');
  return slot ? slot.getBoundingClientRect() : null;
};
