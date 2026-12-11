// Small helpers for building the page.

import { session } from './model.js';
import { OFFICIAL_BACK } from './scryfall.js';
import { artUrl } from './device.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// el('button.round#go', { onclick }, 'Go')
export function el(tag, props = {}, ...kids) {
  const [, name, rest] = tag.match(/^([a-z0-9-]*)(.*)$/i);
  const node = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') node.classList.add(part.slice(1)); else node.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith('--')) node.style.setProperty(prop, val); else node.style[prop] = val;
      }
    }
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid instanceof Node ? kid : String(kid));
  return node;
}

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Picture addresses.
const pic = (owner, path) => `/pic/${session.code}/${owner}/${path}`;
export const playmatUrl = (seat) => (seat?.mat ? pic(seat.id, `mat?v=${seat.mat}`) : '');
export const cardBackUrl = (seat) => (seat?.cardBack ? pic(seat.id, `back?v=${seat.cardBack}`) : OFFICIAL_BACK);
// The face a card shows: custom art first, then the Scryfall picture.
export function faceUrl(c) {
  if (!c?.name) return '';
  if (c.transformed && c.back) return c.artBack ? pic(c.owner, `art/${c.artBack}`) : c.back;
  return c.art ? pic(c.owner, `art/${c.art}`) : c.img;
}
// The same for a card in a saved deck on this device.
export async function deckFaceUrl(c, ids = {}, back = false) {
  const id = back ? ids.artBack : ids.art;
  return (id && (await artUrl(id))) || (back ? c.back : c.img) || '';
}

let toastTimer = 0;
export function toast(text, ms = 2600) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// A picture that shows the card's name if it can't load.
export function cardImage(src, name) {
  const img = el('img', { alt: name || '', decoding: 'async' });
  img.draggable = false;
  img.onerror = () => img.classList.add('broken');
  if (src) img.src = src;
  return img;
}
