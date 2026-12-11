// Holding a card lifts it off the table to look at, with what you can do
// to it in a ring of round buttons around it. Holding your library does
// the same for the library.

import { el, $, faceUrl, cardBackUrl, cardImage } from './util.js';
import { act, find, me, seatOf, table } from './model.js';

let closeTimer = 0;
export function closeLift() {
  const o = $('#lift');
  if (!o) return;
  o.classList.remove('open');
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => o.remove(), 220);
}

function ring(centre, items, { title, note } = {}) {
  $('#lift')?.remove();
  const buttons = items.filter(Boolean).map((it) => el(`button.coin${it.strong ? '.strong' : ''}`, {
    type: 'button',
    onclick: (e) => { e.stopPropagation(); closeLift(); it.run(); },
  }, it.label));
  const box = el('div#lift', { onclick: closeLift },
    el('div.lift-stage', {}, centre, ...buttons),
    title ? el('div.lift-title', {}, title) : null,
    note ? el('div.lift-note', {}, note) : null);
  $('#overlay').append(box);
  // Lay the buttons round the card on an oval that fits the screen.
  const w = innerWidth;
  const h = innerHeight;
  const cw = Math.min(w * 0.46, (h * 0.56) / 1.4, 360);
  const ch = cw * 1.4;
  centre.style.width = `${cw}px`;
  centre.style.height = `${ch}px`;
  // Round a rectangle just outside the card, starting at the top middle.
  const gap = 46;
  const hw = Math.min(w / 2 - 40, cw / 2 + gap);
  const hh = Math.min(h / 2 - 40, ch / 2 + gap * 0.8);
  const perimeter = 4 * (hw + hh);
  const n = buttons.length;
  const along = (d) => {
    d = ((d % perimeter) + perimeter) % perimeter;
    if (d < hw) return [d, -hh];
    d -= hw;
    if (d < 2 * hh) return [hw, -hh + d];
    d -= 2 * hh;
    if (d < 2 * hw) return [hw - d, hh];
    d -= 2 * hw;
    if (d < 2 * hh) return [-hw, hh - d];
    d -= 2 * hh;
    return [-hw + d, -hh];
  };
  buttons.forEach((b, i) => {
    const [x, y] = along(((i + 0.5) / n) * perimeter);
    b.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    b.style.transitionDelay = `${i * 18}ms`;
  });
  requestAnimationFrame(() => box.classList.add('open'));
  return box;
}

function bigCard(c, owner) {
  const front = faceUrl(c);
  const showBack = !c.name;
  const img = cardImage(showBack ? cardBackUrl(owner) : front, c.name);
  const n = el('div.big-card', { onclick: (e) => {
    e.stopPropagation();
    // A double-faced card shows its other side when you tap it.
    if (!c.back) return;
    const other = { ...c, transformed: !n.dataset.other ? !c.transformed : c.transformed };
    n.dataset.other = n.dataset.other ? '' : '1';
    img.src = faceUrl(other);
  } }, img, el('span.card-name', {}, c.name || ''));
  if (c.back) n.append(el('span.flip-hint', {}, 'Tap to see the other side'));
  return n;
}

// Somewhere free-ish near the middle of your battlefield.
const playSpot = () => ({ x: 0.36 + Math.random() * 0.24, y: 0.42 + Math.random() * 0.2 });

export function inspect(id, { fromLibrary = null } = {}) {
  const t = table();
  const hit = fromLibrary ? { card: fromLibrary, seat: me(), zone: 'library' } : find(id);
  if (!hit) return;
  const { card: c, seat, zone } = hit;
  const mine = me();
  const owner = seatOf(c.owner) || mine;
  const move = (to, z, extra = {}) => () => act({ type: 'move', card: c.id, to: to.id, zone: z, ...extra });
  const toField = (to, extra = {}) => move(to, 'battlefield', { ...playSpot(), ...extra });
  const cmd = c.commander;
  let items = [];
  if (zone === 'battlefield') {
    items = [
      { label: c.tapped ? 'Untap' : 'Tap', run: () => act({ type: 'tap', card: c.id }), strong: true },
      { label: c.back && !c.faceDown ? 'Transform' : c.faceDown ? 'Face up' : 'Face down', run: () => act({ type: 'turnOver', card: c.id }) },
      c.back && !c.faceDown ? { label: 'Face down', run: () => act({ type: 'turnOver', card: c.id, faceDown: true }) } : null,
      { label: '+1', run: () => act({ type: 'counter', card: c.id, by: 1 }) },
      { label: '−1', run: () => act({ type: 'counter', card: c.id, by: -1 }) },
      { label: 'Copy', run: () => act({ type: 'copy', card: c.id }) },
      { label: 'Hand', run: move(owner, 'hand') },
      { label: 'Grave', run: move(owner, 'graveyard') },
      { label: 'Exile', run: move(owner, 'exile') },
      { label: 'Top', run: move(owner, 'library') },
      { label: 'Bottom', run: move(owner, 'library', { bottom: true }) },
      cmd ? { label: 'Command', run: move(owner, 'command') } : null,
    ];
  } else if (zone === 'hand') {
    items = [
      { label: 'Play', run: toField(mine), strong: true },
      { label: 'Face down', run: toField(mine, { faceDown: true }) },
      { label: 'Grave', run: move(owner, 'graveyard') },
      { label: 'Exile', run: move(owner, 'exile') },
      { label: 'Top', run: move(owner, 'library') },
      { label: 'Bottom', run: move(owner, 'library', { bottom: true }) },
      cmd ? { label: 'Command', run: move(owner, 'command') } : null,
    ];
  } else if (zone === 'command') {
    items = [
      { label: 'Cast', run: toField(owner), strong: true },
      { label: 'Hand', run: move(owner, 'hand') },
    ];
  } else {
    // Graveyard, exile or your library.
    items = [
      { label: 'Play', run: toField(mine), strong: true },
      { label: 'Hand', run: move(mine, 'hand') },
      zone !== 'graveyard' ? { label: 'Grave', run: move(owner, 'graveyard') } : null,
      zone !== 'exile' ? { label: 'Exile', run: move(owner, 'exile') } : null,
      { label: 'Top', run: move(owner, 'library') },
      { label: 'Bottom', run: move(owner, 'library', { bottom: true }) },
      cmd ? { label: 'Command', run: move(owner, 'command') } : null,
    ];
  }
  const where = zone === 'battlefield' && seat.id !== t.you ? `On ${seat.name}'s side` : '';
  ring(bigCard(c, owner), items, { note: where });
}

export function libraryRing() {
  const mine = me();
  if (!mine) return;
  const stack = el('div.big-card.library-big', {}, cardImage(cardBackUrl(mine), 'Library'), el('b.count', {}, mine.count.library));
  ring(stack, [
    { label: 'Draw', run: () => act({ type: 'draw', n: 1 }), strong: true },
    { label: 'Draw 7', run: () => act({ type: 'draw', n: 7 }) },
    { label: 'Shuffle', run: () => act({ type: 'shuffle' }) },
    { label: 'Search', run: () => import('./panels.js').then((p) => p.searchLibrary()) },
    { label: 'Mill', run: () => act({ type: 'mill' }) },
    { label: 'Exile top', run: () => act({ type: 'mill', zone: 'exile' }) },
    { label: 'Top face down', run: () => act({ type: 'move', card: 'TOP_OF_LIBRARY', to: mine.id, zone: 'battlefield', faceDown: true, ...playSpot() }) },
    { label: 'New hand', run: () => act({ type: 'newHand' }) },
  ], { title: 'Your library' });
}
