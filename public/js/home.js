// The way in: your name, your decks on a shelf, and a table to sit at.

import { el, $, plural, cardImage, deckFaceUrl } from './util.js';
import { decks, chosenDeckId, chooseDeck, deckSize, myName, setMyName, artIds } from './device.js';
import { importSheet, deckOptions } from './decks.js';
import { STARTING_LIFE } from '../shared/rules.js';

const COLOR = { W: '#efe6c8', U: '#3b7fc4', B: '#4a4250', R: '#d0503c', G: '#3f9a5c' };

let life = 40;
let handlers = { open: () => {}, join: () => {} };
export function onHome(h) { handlers = h; }

export function showHome({ code = '', note = '' } = {}) {
  document.body.dataset.screen = 'home';
  const box = $('#home');
  const name = el('input#your-name', { value: myName(), maxlength: 24, autocomplete: 'nickname', placeholder: 'Your name', oninput: (e) => setMyName(e.target.value.trim()) });
  const codeIn = el('input#join-code', { value: code, maxlength: 5, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, placeholder: 'CODE', oninput: (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); } });
  const problem = el('p.problem', {}, note);
  const who = () => {
    const n = name.value.trim();
    if (!n) { problem.textContent = 'Put your name in first.'; name.focus(); return null; }
    setMyName(n);
    return n;
  };
  const lifeButtons = STARTING_LIFE.map((n) => el(`button.seg${n === life ? '.on' : ''}`, { type: 'button', onclick: (e) => {
    life = n;
    e.target.parentNode.querySelectorAll('.seg').forEach((b) => b.classList.toggle('on', b === e.target));
  } }, n));
  const join = el('button#sit-down.pill.strong', { type: 'button', onclick: () => {
    const n = who();
    if (!n) return;
    if (codeIn.value.length !== 5) { problem.textContent = 'Table codes are 5 letters and numbers.'; codeIn.focus(); return; }
    problem.textContent = '';
    handlers.join(codeIn.value, n);
  } }, 'Sit down');
  codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') join.click(); });

  box.replaceChildren(
    el('div.home-card', {},
      el('header.brand', {}, el('div.logo', {}, el('i'), el('i'), el('i'), el('i')), el('h1', {}, 'Planar Bridge'), el('p', {}, 'One table, up to four players, a tablet each.')),
      el('label.field', {}, el('span', {}, 'Your name'), name),
      el('section.shelf-wrap', {}, el('h2', {}, 'Your decks'), el('div#shelf.shelf')),
      el('div.ways', {},
        el('section.way', {}, el('h2', {}, 'Start a table'),
          el('div.segs', { role: 'group', 'aria-label': 'Starting life' }, lifeButtons),
          el('small', {}, 'Starting life'),
          el('button#new-table.pill.strong', { type: 'button', onclick: () => { const n = who(); if (n) { problem.textContent = ''; handlers.open(n, life); } } }, 'New table')),
        el('section.way', {}, el('h2', {}, 'Join a table'), codeIn, el('small', {}, 'Ask for the code, or open their invite link'), join)),
      problem,
      el('p.fine', {}, 'Card data and pictures from Scryfall. Planar Bridge tracks life, not turns: you play the rest of the rules yourselves.')));
  drawShelf();
  if (code && !myName()) name.focus();
}

// Deck boxes standing on a shelf. Tap one to bring it; hold or tap its tab for options.
export function drawShelf() {
  const shelf = $('#shelf');
  if (!shelf) return;
  const list = decks();
  let pick = chosenDeckId();
  if (!list.some((d) => d.id === pick)) { pick = list[0]?.id || ''; chooseDeck(pick || null); }
  shelf.replaceChildren(
    ...list.map((d) => {
      const lead = d.cards.find((c) => c.commander) || d.cards.find((c) => !/^(plains|island|swamp|mountain|forest)$/i.test(c.name)) || d.cards[0];
      const art = cardImage('', '');
      if (lead) deckFaceUrl(lead, artIds(d, lead)).then((u) => { if (u) art.src = u; });
      const stripes = (d.colors?.length ? d.colors : ['C']).map((k) => el('i', { style: { background: COLOR[k] || '#a8a39a' } }));
      return el(`div.deck-box${d.id === pick ? '.picked' : ''}`, { dataset: { id: d.id } },
        el('button.box-face', { type: 'button', title: d.name, onclick: () => { chooseDeck(d.id); drawShelf(); } },
          el('div.box-art', {}, art),
          el('div.box-label', {}, el('b', {}, d.name), el('small', {}, plural(deckSize(d), 'card'))),
          el('div.box-colors', {}, stripes)),
        el('button.box-tab', { type: 'button', 'aria-label': `Options for ${d.name}`, onclick: () => deckOptions(d.id, drawShelf) }, '•••'));
    }),
    el('button.deck-box.add', { type: 'button', onclick: () => importSheet({ after: drawShelf }) }, el('span', {}, '+'), el('small', {}, 'Add a deck')));
}
