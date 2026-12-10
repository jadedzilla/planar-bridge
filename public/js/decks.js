// Saved decks: how a deck looks on the shelf, importing a pasted list, a
// deck's own card back, and custom art for its cards.

import { parseDeckList, findCommanders, guessDeckName, isBasic } from './decklist.js';
import { resolveEntries, tableCard, OFFICIAL_BACK } from './scryfall.js';
import { decks, deckById, saveDeck, updateDeck, deleteDeck, artKey, putArt, newArtId, artUrl, pruneArt, deckSize } from './store.js';
import { shrinkCardPicture, blobToDataUrl, pickFiles } from './images.js';
import { openSheet, closeSheet, refreshSheet } from './sheet.js';
import { $, esc, norm, toast } from './util.js';

const SLEEVES = ['#4f7fd0', '#c0504d', '#4f9a6c', '#8a6cc2', '#d08a3a', '#3f9aa6', '#b5577f'];
export function sleeveOf(d) {
  let h = 0;
  for (const ch of d.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SLEEVES[h % SLEEVES.length];
}
export function faceCardOf(d) {
  return d.cards.find((c) => c.commander && c.img) || d.cards.find((c) => c.img && !isBasic(c.name)) || d.cards.find((c) => c.img) || null;
}

// The official mana symbols from Scryfall, with a drawn pip underneath if they can't load.
const COLOR_NAME = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };
export function manaPips(colors) {
  if (!Array.isArray(colors)) return '';
  const list = colors.length ? colors : ['C'];
  return `<span class="pips" aria-label="${list.map((c) => COLOR_NAME[c]).join(', ')}">${list.map((c) =>
    `<span class="pip pip-${c}"><b>${c}</b><img src="https://svgs.scryfall.io/card-symbols/${c}.svg" alt="" onerror="this.remove()"></span>`).join('')}</span>`;
}

// A deck as a sleeved stack of cards, as thick as the deck, its face card on top.
export function deckStackHtml(d) {
  const face = faceCardOf(d);
  const depth = Math.min(9, Math.max(2, Math.round(deckSize(d) / 12)));
  return `<div class="deck-stack" style="--sleeve:${sleeveOf(d)};--depth:${depth}">
    <div class="deck-top">${face ? `<img src="${esc(face.img)}" alt="" loading="lazy">` : `<i class="back" style="--card-back:url('${d.cardBack || OFFICIAL_BACK}')"></i>`}</div>
    ${manaPips(d.colors)}</div>`;
}

// ---------- Importing or editing a deck ----------
export function openDeckEditor({ deckId = null, onSaved } = {}) {
  const existing = deckId ? deckById(deckId) : null;
  const draft = { back: existing?.cardBack || '', busy: false };
  openSheet('deck-edit', (sheet) => {
    if (sheet.dataset.built === (deckId || 'new')) return;
    sheet.dataset.built = deckId || 'new';
    sheet.innerHTML = `<button class="btn small sheet-close" data-close>Cancel</button>
      <h3>${existing ? 'Edit deck' : 'New deck'}</h3>
      <p class="note">Export your deck as text from Moxfield, Archidekt, MTG Arena, MTGO, MTGGoldfish, TappedOut, ManaBox or anywhere else, and paste it here. Mark foils with *F* and etched foils with *E*.</p>
      <label class="field">Name <input id="deckName" maxlength="60" placeholder="Named after the commander if left empty" value="${esc(existing?.name || '')}"></label>
      <label class="field">Deck list <textarea id="deckText" rows="10" spellcheck="false" placeholder="1 Sol Ring&#10;1 Arcane Signet&#10;…">${esc(existing?.text || '')}</textarea></label>
      <div class="back-row">
        <div class="back-preview"></div>
        <div><b>Card back</b><p class="note" id="backMsg"></p>
        <div class="row"><button class="btn small" data-back="pick">Choose a picture</button><button class="btn small" data-back="clear" hidden>Use the official back</button></div></div>
      </div>
      <div id="cmdrPick"></div>
      <div class="row end"><span id="deckStatus" class="note grow"></span>
        ${existing ? '<button class="btn" data-del>Delete deck</button>' : ''}
        <button class="btn primary" data-save>${existing ? 'Save' : 'Import'}</button></div>`;
    showBack();
    sheet.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b || draft.busy) return;
      if (b.dataset.back === 'pick') {
        const [file] = await pickFiles();
        if (!file) return;
        try { draft.back = await blobToDataUrl(await shrinkCardPicture(file, 110 * 1024)); } catch (err) { toast(err.message); }
        showBack();
      }
      if (b.dataset.back === 'clear') { draft.back = ''; showBack(); }
      if (b.dataset.del !== undefined) {
        if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = 'Tap again to delete'; b.classList.add('danger'); return; }
        deleteDeck(existing.id);
        closeSheet();
        onSaved?.(null);
      }
      if (b.dataset.save !== undefined) save();
    };
  }, { wide: true, live: false });

  function showBack() {
    const prev = $('.back-preview');
    if (!prev) return;
    prev.style.setProperty('--card-back', `url("${draft.back || OFFICIAL_BACK}")`);
    $('[data-back="clear"]').hidden = !draft.back;
    $('#backMsg').textContent = draft.back ? 'Everyone at the table sees this back on your cards.' : 'The official Magic card back. Choose a picture to give this deck its own.';
  }

  async function save() {
    const text = $('#deckText').value;
    const status = $('#deckStatus');
    const typedName = $('#deckName').value.trim();
    // Only the name or back changed: no need to look the cards up again.
    if (existing && text === existing.text) {
      const deck = saveDeck({ id: existing.id, name: typedName || existing.name, cardBack: draft.back || null });
      closeSheet();
      return onSaved?.(deck);
    }
    const entries = parseDeckList(text);
    if (!entries.length) { status.textContent = 'No cards found in that list.'; return; }
    draft.busy = true;
    $('[data-save]').disabled = true;
    let found;
    try {
      found = await resolveEntries(entries, (msg) => { status.textContent = msg; });
    } catch (err) {
      draft.busy = false;
      $('[data-save]').disabled = false;
      status.textContent = `Couldn't reach Scryfall (${err.message}). Check the connection and try again.`;
      return;
    }
    const guess = findCommanders(entries, found);
    if (guess) {
      const picks = guess.sure || await askCommander(entries, found, guess.ask);
      for (const i of picks) entries[i].commander = true;
    }
    const cards = [];
    const missing = [];
    const colors = new Set();
    entries.forEach((e, i) => {
      const sc = found[i];
      if (!sc) return missing.push(e.name);
      for (const c of sc.color_identity || []) colors.add(c);
      const card = tableCard(e, sc);
      for (let k = 0; k < e.qty; k++) cards.push(card);
    });
    draft.busy = false;
    $('[data-save]').disabled = false;
    if (!cards.length) { status.textContent = "None of those cards could be found on Scryfall."; return; }
    let deck;
    try {
      deck = saveDeck({
        id: existing?.id,
        name: typedName || guessDeckName(text, cards, decks().length),
        text,
        cards,
        colors: ['W', 'U', 'B', 'R', 'G'].filter((c) => colors.has(c)),
        cardBack: draft.back || null,
      });
    } catch (err) {
      status.textContent = err.message;
      return;
    }
    closeSheet();
    toast(missing.length
      ? `Saved ${deck.name} (${cards.length} cards). Not found: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ` and ${missing.length - 6} more` : ''}.`
      : `Saved ${deck.name} (${cards.length} cards).`, missing.length ? 7000 : 3000);
    onSaved?.(deck);
  }
}

// The list doesn't say which card is the commander: ask.
function askCommander(entries, found, candidates) {
  return new Promise((resolve) => {
    const box = $('#cmdrPick');
    box.innerHTML = `<div class="cmdr-pick"><p><b>Which card is your commander?</b> The list doesn't say. Pick one, or two for partners or a background.</p>
      <div class="cmdr-options">${candidates.map((i, n) => `<label class="check"><input type="checkbox" value="${i}"${n === 0 ? ' checked' : ''}> ${esc(found[i].name)}</label>`).join('')}</div>
      <div class="row"><button class="btn small primary" data-c="ok">Use as commander</button><button class="btn small" data-c="none">No commander</button></div></div>`;
    $('#deckStatus').textContent = '';
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const boxes = [...box.querySelectorAll('input')];
    for (const b of boxes) b.onchange = () => {
      const on = boxes.filter((x) => x.checked);
      if (on.length > 2) on.find((x) => x !== b).checked = false;
    };
    box.querySelector('[data-c="ok"]').onclick = (e) => { e.stopPropagation(); box.innerHTML = ''; resolve(boxes.filter((x) => x.checked).map((x) => Number(x.value))); };
    box.querySelector('[data-c="none"]').onclick = (e) => { e.stopPropagation(); box.innerHTML = ''; resolve([]); };
  });
}

// ---------- Custom card art ----------
// Any card can show your own picture instead of Scryfall's. Everyone at the
// table sees it. Pick card by card, or add many files at once and they're
// matched to cards by file name.
function artSlots(deck) {
  const out = [];
  const seen = new Set();
  for (const c of deck.cards) {
    const faces = c.name.replace(/\s*\([^()]*\)$/, '').split(' // ');
    for (const second of c.back ? [false, true] : [false]) {
      const key = artKey(c.name, second);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, label: second ? `${faces[1] || faces[0]} (back)` : faces[0], img: second ? c.back : c.img, art: deck.art?.[key] || '' });
    }
  }
  return out;
}
const loose = (s) => norm(s).replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '');

export function openArtSheet(deckId) {
  openSheet('art', async (sheet) => {
    const deck = deckById(deckId);
    if (!deck) return closeSheet();
    const slots = artSlots(deck);
    const urls = await Promise.all(slots.map((s) => (s.art ? artUrl(s.art) : '')));
    sheet.innerHTML = `<button class="btn small sheet-close" data-close>Done</button>
      <h3>Card art · ${esc(deck.name)}</h3>
      <p class="note">Tap a card to give it your own picture, or add a batch of files named after the cards. Pictures stay on this device and are shown to the table when you bring the deck.</p>
      <div class="row"><button class="btn primary" data-bulk>Add many pictures</button><span id="artMsg" class="note grow"></span></div>
      <div class="card-grid">${slots.map((s, i) => `<button class="grid-card${s.art ? ' custom' : ''}" data-slot="${i}" title="${esc(s.label)}">
        <img src="${esc(urls[i] || s.img)}" alt="${esc(s.label)}" loading="lazy"><span>${esc(s.label)}</span>${s.art ? '<i class="x" data-clear>×</i>' : ''}</button>`).join('')}</div>`;
    sheet.onclick = async (e) => {
      const clear = e.target.closest('[data-clear]');
      const slotBtn = e.target.closest('[data-slot]');
      if (clear && slotBtn) {
        const s = slots[slotBtn.dataset.slot];
        updateDeck(deckId, (d) => { delete d.art[s.key]; });
        pruneArt();
        return refreshSheet();
      }
      if (slotBtn) {
        const [file] = await pickFiles();
        if (file) await setArt([[slots[slotBtn.dataset.slot], file]]);
        return;
      }
      if (e.target.closest('[data-bulk]')) {
        const files = await pickFiles({ multiple: true });
        if (!files.length) return;
        const pairs = [];
        const unmatched = [];
        for (const f of files) {
          const name = loose(f.name);
          const slot = slots.find((s) => loose(s.label) === name) || slots.find((s) => name.length > 3 && (loose(s.label).startsWith(name) || name.startsWith(loose(s.label))));
          if (slot) pairs.push([slot, f]); else unmatched.push(f.name);
        }
        await setArt(pairs);
        if (unmatched.length) toast(`No card matched: ${unmatched.slice(0, 5).join(', ')}${unmatched.length > 5 ? '…' : ''}`, 6000);
      }
    };
    async function setArt(pairs) {
      let n = 0;
      for (const [slot, file] of pairs) {
        $('#artMsg') && ($('#artMsg').textContent = `Saving ${++n} of ${pairs.length}…`);
        try {
          const id = newArtId();
          await putArt(id, await shrinkCardPicture(file));
          updateDeck(deckId, (d) => { d.art = d.art || {}; d.art[slot.key] = id; });
        } catch (err) { toast(err.message); }
      }
      pruneArt();
      refreshSheet();
    }
  }, { wide: true, live: false });
}
