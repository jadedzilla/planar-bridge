// Card elements. Each card the player can see has exactly one element, kept
// by id, so when a card changes zone the same element moves and glides from
// where it was to where it is now (FLIP: measure, move, then animate the gap).
//
//   .card            position and size; glides use its transform
//    .card-turn      rotation: tapped, or its angle in the fanned hand
//     .card-flip     turns over (face down, transform) around the Y axis
//      .face.front   the card picture
//      .face.back    the card back, or a double-faced card's other side
//      .foil         sheen for foil and etched cards
//     .counter       counter badge

import { app, picUrl, playerById } from './state.js';
import { OFFICIAL_BACK } from './scryfall.js';
import { reduceMotion } from './util.js';

const els = new Map();
export const cardEls = els;

export function cardElement(id) {
  let el = els.get(id);
  if (!el) {
    el = document.createElement('div');
    el.className = 'card';
    el.dataset.id = id;
    el.innerHTML = `<div class="card-turn"><div class="card-flip">
      <div class="face front"><img alt="" draggable="false" decoding="async"><span class="card-name"></span></div>
      <div class="face back"><img alt="" draggable="false" decoding="async"></div>
      <div class="foil"></div>
    </div><b class="counter" hidden></b><span class="token-tag" hidden>Token</span></div>`;
    els.set(id, el);
  }
  return el;
}

// Image loading: remember which pictures failed so the drawn fallback shows instead.
function setImg(img, src) {
  if (img.dataset.src === (src || '')) return;
  img.dataset.src = src || '';
  img.classList.remove('broken');
  if (src) {
    img.onerror = () => img.classList.add('broken');
    img.src = src;
  } else {
    img.removeAttribute('src');
  }
}

export function backOf(ownerId) {
  const p = playerById(ownerId);
  return p?.cardBack ? picUrl(p.id, 'back', p.cardBack) : OFFICIAL_BACK;
}

// Fills a card element in from the card as we can see it.
export function paintCard(el, c, zone) {
  const owner = playerById(c.owner);
  const known = !!c.name;
  const front = c.art ? picUrl(c.owner, 'art', c.art) : c.img;
  const second = c.artBack ? picUrl(c.owner, 'art', c.artBack) : c.back;
  const showsBack = !known || c.faceDown;
  const turned = !showsBack && c.transformed && !!second;

  el.dataset.zone = zone;
  if (zone !== 'hand') {
    // The fan angle and stacking belong to the hand only.
    el.style.removeProperty('--turn');
    el.style.zIndex = '';
  }
  el.dataset.owner = c.owner;
  el.style.setProperty('--sleeve', owner?.color || '#777');
  el.classList.toggle('tapped', !!c.tapped && zone === 'battlefield');
  el.classList.toggle('flipped', showsBack || turned);
  el.classList.toggle('commander', !!c.commander);
  if (c.finish && known && !c.faceDown) el.dataset.finish = c.finish; else delete el.dataset.finish;

  setImg(el.querySelector('.front img'), known ? front : '');
  el.querySelector('.card-name').textContent = known ? c.name : '';
  // The back face shows the other side of a double-faced card when it's
  // turned, and the card back the rest of the time.
  setImg(el.querySelector('.back img'), turned ? second : backOf(c.owner));
  el.querySelector('.back').classList.toggle('card-back', !turned);

  const counter = el.querySelector('.counter');
  counter.hidden = !c.counters || zone !== 'battlefield';
  counter.textContent = c.counters > 0 ? `+${c.counters}` : String(c.counters || '');
  el.querySelector('.token-tag').hidden = !c.token;
  el.title = known ? c.name : '';
  return el;
}

export function rectOf(el) {
  return el.getBoundingClientRect();
}

// Where every card is on screen right now (mid-animation included).
export function snapshot() {
  const out = new Map();
  for (const [id, el] of els) if (el.isConnected && !el.classList.contains('lifted')) out.set(id, rectOf(el));
  return out;
}

// The size a card is drawn at, compared with its layout size (mats in the
// table view are shrunk).
export function zoomOf(el) {
  return el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1;
}

const GLIDE_MS = 420;

// Animates the element from the screen rectangle `from` to where it sits now.
export function glideFrom(el, from, { ms = GLIDE_MS, delay = 0, arc = 0, flip = false, spin = 0, fade = false } = {}) {
  el._glide?.cancel();
  const to = el.getBoundingClientRect();
  if (!to.width || reduceMotion.matches) return null;
  const k = to.width / el.offsetWidth;
  const s = from.width / to.width;
  const dx = (from.left - to.left) / k;
  const dy = (from.top - to.top) / k;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(s - 1) < 0.01 && !flip && !fade) return null;
  // The path is one smooth curve, sampled, with a single easing over the whole
  // flight, so the card never pauses partway.
  const frames = [];
  const steps = arc ? 20 : 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lift = arc ? Math.sin(Math.PI * t) * arc : 0;
    const x = dx * (1 - t);
    const y = dy * (1 - t) - lift;
    const sc = s + (1 - s) * t + (arc ? Math.sin(Math.PI * t) * 0.12 : 0);
    const r = spin * (1 - t);
    frames.push({ transform: `translate(${x}px, ${y}px) scale(${sc}) rotate(${r}deg)`, opacity: fade ? Math.min(1, t * 3) : 1, offset: t });
  }
  const anim = el.animate(frames, { duration: ms, delay, easing: 'cubic-bezier(.25,.1,.2,1)', fill: 'backwards' });
  el._glide = anim;
  if (flip) {
    const inner = el.querySelector('.card-flip');
    inner.animate([
      { transform: 'rotateY(180deg)', offset: 0 },
      { transform: 'rotateY(180deg)', offset: 0.35 },
      { transform: 'rotateY(0deg)', offset: 1 },
    ], { duration: ms, delay, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'backwards' });
  }
  anim.onfinish = anim.oncancel = () => { if (el._glide === anim) el._glide = null; };
  return anim;
}

// A copy of a card that flies off on its own (to another player's edge, into
// a library) after the real card has left this screen.
export function flyGhost(fromRect, sourceEl, to, { ms = 520, spin = 0, flipDown = false, fadeOut = true } = {}) {
  if (reduceMotion.matches || !fromRect?.width) return;
  const ghost = sourceEl.cloneNode(true);
  ghost.classList.add('ghost-flight');
  ghost.classList.remove('lifted');
  Object.assign(ghost.style, {
    position: 'fixed', left: fromRect.left + 'px', top: fromRect.top + 'px',
    width: fromRect.width + 'px', height: fromRect.height + 'px', margin: 0,
  });
  ghost.style.setProperty('--cw', fromRect.width + 'px');
  document.body.append(ghost);
  const s = to.width ? to.width / fromRect.width : 1;
  const dx = to.left - fromRect.left;
  const dy = to.top - fromRect.top;
  const anim = ghost.animate([
    { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
    { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(${spin}deg)`, opacity: fadeOut ? 0.15 : 1 },
  ], { duration: ms, easing: 'cubic-bezier(.3,.1,.3,1)', fill: 'forwards' });
  if (flipDown) {
    ghost.querySelector('.card-flip')?.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(180deg)' }], { duration: ms * 0.7, easing: 'ease-in-out', fill: 'forwards' });
  }
  anim.onfinish = () => ghost.remove();
}

// Keeps card pictures warm in the browser so nothing pops in on a move.
const warm = new Map();
export function preload(url) {
  if (!url || warm.has(url)) return;
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  warm.set(url, img);
  if (warm.size > 600) warm.delete(warm.keys().next().value);
}
export function preloadTable() {
  for (const p of app.s?.players || []) {
    if (p.cardBack) preload(picUrl(p.id, 'back', p.cardBack));
    for (const list of Object.values(p.zones)) {
      for (const c of list) {
        if (c.img) preload(c.art ? picUrl(c.owner, 'art', c.art) : c.img);
        if (c.back) preload(c.artBack ? picUrl(c.owner, 'art', c.artBack) : c.back);
      }
    }
  }
  preload(OFFICIAL_BACK);
}
