// Real glass: the buttons and plates bend what's underneath them, like a
// thick, rounded piece of glass. Each control gets a lens made for its own
// size and corner: a map drawn in code that pushes the picture sideways
// near the rim and leaves the middle clear.
//
// Chrome and Android bend the backdrop directly (backdrop-filter with an
// SVG filter). Safari can't do that yet, so there each table control holds
// a live copy of the table underneath it and bends that copy instead.

import { $ } from './util.js';

const HOSTS = '.round, .plate, #life, .pill, .coin, #lean, #toast';
const NS = 'http://www.w3.org/2000/svg';

const ua = navigator.userAgent;
const blink = /Chrome\/|Chromium\//.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
const asked = new URLSearchParams(location.search).get('lens') || localStorage.getItem('pb:lens');
export const lensMode = ['backdrop', 'copy', 'off'].includes(asked) ? asked : blink ? 'backdrop' : 'copy';

let defs;
const made = new Map(); // size key -> filter id

// ---------- The lens map ----------
// Red and green hold how far to look sideways (0.5 = straight through).
// Near the rim the glass looks inward, so the picture under the edge is
// stretched out to the rim, the way a curved edge bends light.
function drawMap(w, h, r, bezel) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const hw = w / 2, hh = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hw, py = y + 0.5 - hh;
      const qx = Math.abs(px) - (hw - r), qy = Math.abs(py) - (hh - r);
      let depth, nx, ny; // how far inside the edge, and the way out
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(qx, qy) || 1;
        depth = r - l; nx = (qx / l) * Math.sign(px); ny = (qy / l) * Math.sign(py);
      } else if (qx > qy) {
        depth = r - qx; nx = Math.sign(px); ny = 0;
      } else {
        depth = r - qy; nx = 0; ny = Math.sign(py);
      }
      const t = Math.min(1, Math.max(0, depth / bezel));
      const push = (1 - t) ** 2.2; // strong at the rim, gone by the middle
      const i = (y * w + x) * 4;
      img.data[i] = Math.round(255 * (0.5 - (nx * push) / 2));
      img.data[i + 1] = Math.round(255 * (0.5 - (ny * push) / 2));
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}

function lensFor(w, h, r) {
  w = Math.round(w); h = Math.round(h); r = Math.min(Math.round(r), Math.floor(Math.min(w, h) / 2));
  const key = `${w}x${h}r${r}`;
  if (made.has(key)) return made.get(key);
  if (!defs) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    defs = document.createElementNS(NS, 'defs');
    svg.append(defs);
    document.body.append(svg);
  }
  const short = Math.min(w, h);
  const bezel = Math.max(10, Math.min(short / 2, 30));
  const reach = Math.min(22, short * 0.22); // furthest the rim looks inward, in px
  const id = `lens-${key}`;
  const f = document.createElementNS(NS, 'filter');
  f.id = id;
  for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, v);
  f.innerHTML = `
    <feImage href="${drawMap(w, h, r, bezel)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>
    <feGaussianBlur in="SourceGraphic" stdDeviation="1.6" result="soft"/>
    <feDisplacementMap in="soft" in2="map" scale="${(reach * 2).toFixed(1)}" xChannelSelector="R" yChannelSelector="G" result="bent"/>
    <feColorMatrix in="bent" type="saturate" values="1.5"/>`;
  defs.append(f);
  made.set(key, id);
  return id;
}

function radiusOf(n, w, h) {
  const v = getComputedStyle(n).borderTopLeftRadius;
  const r = parseFloat(v) || 0;
  return v.endsWith('%') ? (Math.min(w, h) * r) / 100 : r;
}

// ---------- Chrome: bend the backdrop ----------
const fitted = new WeakMap();
function fitBackdrop(n) {
  const w = n.offsetWidth, h = n.offsetHeight;
  if (!w || !h) return;
  const r = radiusOf(n, w, h);
  const sig = `${w}x${h}r${Math.round(r)}`;
  if (fitted.get(n) === sig) return;
  fitted.set(n, sig);
  n.style.backdropFilter = `url(#${lensFor(w, h, r)})`;
  n.style.webkitBackdropFilter = '';
}

// ---------- Safari: bend a copy of the table ----------
const views = new Map(); // host -> { box, glass, copy, x, y, sig }
let stale = true;
let worldOnly = true;
let lastCopy = 0;

function freshCopy() {
  const game = $('#game');
  const copy = game.cloneNode(true);
  // Ids become classes (as-world, as-hand…) so the styles still dress the
  // copy but nothing looking for the real table finds it.
  for (const e of [copy, ...copy.querySelectorAll('[id]')]) { e.classList.add(`as-${e.id}`); e.removeAttribute('id'); }
  copy.classList.add('lens-copy');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  return copy;
}

function fitCopy(n) {
  const w = n.offsetWidth, h = n.offsetHeight;
  if (!w || !h) return;
  let v = views.get(n);
  if (!v) {
    const box = document.createElement('div');
    box.className = 'lens-view';
    const glass = document.createElement('div');
    glass.className = 'lens-glass';
    box.append(glass);
    n.prepend(box);
    n.classList.add('lensed');
    v = { box, glass, copy: null, sig: '' };
    views.set(n, v);
  }
  const r = radiusOf(n, w, h);
  const sig = `${w}x${h}r${Math.round(r)}`;
  if (v.sig !== sig) {
    v.sig = sig;
    v.glass.style.filter = `url(#${lensFor(w, h, r)})`;
  }
  if (!v.copy || (stale && !worldOnly)) {
    const copy = freshCopy();
    v.copy ? v.copy.replaceWith(copy) : v.glass.append(copy);
    v.copy = copy;
    v.x = v.y = v.vw = v.vh = undefined;
  } else if (stale) {
    const src = $('#world'), dst = v.copy.querySelector('.as-world');
    if (src && dst) dst.style.cssText = src.style.cssText;
  }
  const vw = innerWidth, vh = innerHeight;
  if (v.vw !== vw || v.vh !== vh) {
    v.vw = vw; v.vh = vh;
    Object.assign(v.copy.style, { inset: 'auto', left: '0px', top: '0px', width: `${vw}px`, height: `${vh}px` });
  }
  const b = n.getBoundingClientRect();
  const x = Math.round(b.left + n.clientLeft), y = Math.round(b.top + n.clientTop);
  if (v.x !== x || v.y !== y) {
    v.x = x; v.y = y;
    v.copy.style.transform = `translate(${-x}px, ${-y}px)`;
  }
}

function watchTable() {
  const game = $('#game');
  new MutationObserver((list) => {
    stale = true;
    const w = $('#world');
    if (!list.every((m) => m.target === w && m.type === 'attributes')) worldOnly = false;
  }).observe(game, { subtree: true, childList: true, attributes: true, characterData: true });
  window.addEventListener('resize', () => { stale = true; worldOnly = false; });
}

// ---------- Keeping every control fitted ----------
function tick(now) {
  requestAnimationFrame(tick);
  const onTable = document.body.dataset.screen === 'game';
  if (lensMode === 'backdrop') {
    document.querySelectorAll(HOSTS).forEach(fitBackdrop);
    return;
  }
  for (const [n, v] of views) if (!n.isConnected) { views.delete(n); v.box.remove(); }
  if (!onTable) return;
  // Copying the whole table is the costly part, so a moving camera only
  // moves the copies, and anything else re-copies at most ~12 times a second.
  if (stale && !worldOnly && now - lastCopy < 80) return;
  if (stale && !worldOnly) lastCopy = now;
  document.querySelectorAll('#hud .round, #life, #plates .plate, #lean').forEach((n) => {
    if (n.offsetParent || getComputedStyle(n).position === 'fixed') fitCopy(n);
  });
  stale = false; worldOnly = true;
}

export function startLens() {
  document.body.dataset.lens = lensMode;
  if (lensMode === 'off') return;
  if (lensMode === 'copy') watchTable();
  requestAnimationFrame(tick);
}
