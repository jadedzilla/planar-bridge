// One element per card. A card has two faces back to back, so turning it
// over, or drawing it face down and flipping it into your hand, is a real
// flip rather than a picture swap.

import { el, cardImage, faceUrl, cardBackUrl } from './util.js';
import { seatOf } from './model.js';

export function makeCard(id) {
  const front = cardImage('', '');
  const back = cardImage('', '');
  return el('div.card', { dataset: { id } },
    el('div.flip', {},
      el('div.face.front', {}, front, el('span.card-name')),
      el('div.face.back', {}, back)),
    el('div.counters'));
}

// Brings an element up to date with the card it shows.
export function dressCard(n, c, { hidden = false } = {}) {
  const front = n.querySelector('.front img');
  const name = n.querySelector('.card-name');
  const back = n.querySelector('.back img');
  const face = faceUrl(c);
  if (face && front.getAttribute('src') !== face) { front.classList.remove('broken'); front.src = face; }
  if (!face) front.removeAttribute('src');
  name.textContent = c.name || '';
  const owner = seatOf(c.owner);
  const backSrc = cardBackUrl(owner);
  if (back.getAttribute('src') !== backSrc) { back.classList.remove('broken'); back.src = backSrc; }
  n.classList.toggle('down', hidden || !c.name || !!c.faceDown);
  n.classList.toggle('peek', !!c.faceDown && !!c.name); // face down, but you may look
  n.classList.toggle('token', !!c.token);
  n.classList.toggle('commander', !!c.commander);
  n.classList.toggle('foil', c.finish === 'foil' || c.finish === 'etched');
  const counters = n.querySelector('.counters');
  const k = c.counters || 0;
  counters.textContent = k ? (k > 0 ? `+${k}` : String(k)) : '';
  counters.hidden = !k;
  n.dataset.owner = c.owner;
}
