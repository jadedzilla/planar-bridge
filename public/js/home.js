// The home screen: your name, starting or joining a table, and the shelf of
// decks saved on this device.

import { decks, deckById, pickedDeckId, pickDeck, savedName, saveName, updateDeck } from './store.js';
import { deckStackHtml, openDeckEditor, openArtSheet } from './decks.js';
import { colorsOf } from './scryfall.js';
import { $, esc, local } from './util.js';
import { deckSize } from './store.js';

const DRAWER = 'ps:decksOpen';
let handlers = {};

export function initHome(on) {
  handlers = on;
  $('#nameInput').value = savedName();
  const codeFromUrl = (location.pathname.match(/^\/s\/([A-Za-z0-9]{5})/) || [])[1];
  if (codeFromUrl) {
    $('#codeInput').value = codeFromUrl.toUpperCase();
    $('#landing').classList.add('invited');
    $('#joinBtn').textContent = `Join table ${codeFromUrl.toUpperCase()}`;
  }
  const name = () => {
    const n = $('#nameInput').value.trim();
    if (!n) { $('#nameInput').focus(); error('Type your name first.'); return null; }
    saveName(n);
    return n;
  };
  $('#createBtn').onclick = () => { const n = name(); if (n) handlers.create(n, Number($('#lifeSelect').value)); };
  $('#joinBtn').onclick = () => {
    const n = name();
    const code = $('#codeInput').value.trim().toUpperCase();
    if (!n) return;
    if (!/^[A-Z0-9]{5}$/.test(code)) { $('#codeInput').focus(); return error('A table code is five letters and numbers.'); }
    handlers.join(n, code);
  };
  $('#codeInput').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('#codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#joinBtn').click(); });
  $('#deckTab').onclick = () => setDrawer(!$('#deckDrawer').classList.contains('open'));
  setDrawer(local.get(DRAWER, true) !== false, true);
  $('#deckShelf').onclick = onShelfClick;
  renderShelf();
  fillColors();
}

export function error(text) {
  $('#landingError').textContent = text || '';
}

export function busy(on) {
  $('#createBtn').disabled = on;
  $('#joinBtn').disabled = on;
}

function setDrawer(open, instant) {
  const drawer = $('#deckDrawer');
  drawer.classList.toggle('instant', !!instant);
  drawer.classList.toggle('open', open);
  $('#deckTab').setAttribute('aria-expanded', open);
  local.set(DRAWER, open);
  if (instant) requestAnimationFrame(() => drawer.classList.remove('instant'));
}

export function renderShelf() {
  const list = decks();
  const picked = pickedDeckId();
  const pick = deckById(picked);
  $('#deckTabPick').textContent = pick ? `· ${pick.name}` : '';
  $('#deckShelf').innerHTML = list.map((d) => `
    <div class="deck-slot${d.id === picked ? ' picked' : ''}">
      <button class="deck-pick" data-deck="${d.id}" role="radio" aria-checked="${d.id === picked}">
        ${deckStackHtml(d)}<span class="deck-name">${esc(d.name)}</span><small>${deckSize(d)} cards</small>
      </button>
      <div class="deck-tools"><button class="link" data-edit="${d.id}">Edit</button><button class="link" data-art="${d.id}">Art</button></div>
    </div>`).join('') + `
    <div class="deck-slot"><button class="deck-pick new" data-new><div class="deck-stack new-stack"><span>+</span></div><span class="deck-name">New deck</span><small>Paste a list</small></button></div>`;
  $('#deckHint').textContent = list.length ? (pick ? `${pick.name} comes with you when you sit down.` : 'Tap the deck you want to bring.') : 'Import a deck to bring it to the table.';
}

function onShelfClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.deck) {
    pickDeck(pickedDeckId() === b.dataset.deck ? '' : b.dataset.deck);
    return renderShelf();
  }
  if (b.dataset.edit) return openDeckEditor({ deckId: b.dataset.edit, onSaved: () => renderShelf() });
  if (b.dataset.art) return openArtSheet(b.dataset.art);
  if (b.dataset.new !== undefined) openDeckEditor({ onSaved: (deck) => { if (deck) pickDeck(deck.id); renderShelf(); } });
}

// Decks saved before colours were kept get them filled in from Scryfall.
async function fillColors() {
  for (const d of decks().filter((x) => !Array.isArray(x.colors))) {
    try {
      const colors = await colorsOf(d);
      updateDeck(d.id, (x) => { x.colors = colors; });
      renderShelf();
    } catch { return; }
  }
}
