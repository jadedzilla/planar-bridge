// Decks on this device: pasting a list in, picking the commander when the
// list doesn't say, custom card art and card backs.

import { el, plural, toast, deckFaceUrl, cardImage } from './util.js';
import { readDeckList, guessCommanders, nameForDeck } from './decklist.js';
import { lookUp, tableCard, colorIdentity, OFFICIAL_BACK } from './scryfall.js';
import {
  decks, deck, saveDeck, changeDeck, forgetDeck, chooseDeck, artKey, newArtId, writeArt, tidyArt,
} from './device.js';
import { cardPicture, choosePictures, asDataUrl } from './pictures.js';
import { sheet, closeSheet } from './panels.js';

// ---------- Pasting a list ----------
export function importSheet({ id = null, after = () => {} } = {}) {
  const old = id ? deck(id) : null;
  const area = el('textarea.paste', {
    rows: 12,
    spellcheck: false,
    placeholder: 'Paste a deck list here.\n\nAny deckbuilder\'s text export works:\nMoxfield, Archidekt, MTG Arena, MTGO, ManaBox…\n\n1 Sol Ring\n1 Command Tower\n…',
    value: old?.text || '',
  });
  const status = el('p.status');
  const go = el('button.pill.strong', { type: 'button' }, old ? 'Update deck' : 'Look up cards');
  go.onclick = async () => {
    const text = area.value;
    const entries = readDeckList(text);
    if (!entries.length) { status.textContent = "That doesn't look like a deck list. Each line should start with a number, like \"1 Sol Ring\"."; return; }
    go.disabled = area.disabled = true;
    try {
      const found = await lookUp(entries, (m) => { status.textContent = m; });
      const guess = guessCommanders(entries, found);
      let leaders = [];
      if (guess?.sure) leaders = guess.sure;
      else if (guess?.ask) leaders = await pickCommander(entries, found, guess.ask);
      if (leaders === null) { status.textContent = ''; return; }
      leaders.forEach((i) => { entries[i].commander = true; });
      const cards = [];
      const missing = [];
      entries.forEach((e, i) => {
        if (!found[i]) { missing.push(e.name); return; }
        for (let k = 0; k < e.count; k++) cards.push(tableCard(e, found[i]));
      });
      if (!cards.length) throw new Error("Scryfall didn't know any of those cards.");
      const d = saveDeck({ id: old?.id, name: old?.name || nameForDeck(text, cards, decks().length), text, cards });
      chooseDeck(d.id);
      colorIdentity(d).then((colors) => changeDeck(d.id, (x) => { x.colors = colors; })).catch(() => {});
      closeSheet();
      toast(missing.length ? `Saved ${d.name}. Not found: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}` : `Saved ${d.name} (${plural(cards.length, 'card')}).`, missing.length ? 6000 : 2600);
      after(d);
    } catch (e) {
      status.textContent = /fetch|network/i.test(e.message) ? "Couldn't reach Scryfall. Check the connection and try again." : e.message;
    } finally {
      go.disabled = area.disabled = false;
    }
  };
  sheet(old ? `Update ${old.name}` : 'Add a deck', () => [area, status, el('div.row.end', {}, go)], { wide: true });
  setTimeout(() => area.focus(), 80);
}

// The list didn't say who leads it: ask, from its legendary creatures.
function pickCommander(entries, found, options) {
  return new Promise((done) => {
    const chosen = new Set();
    let finished = false;
    const finish = (v) => { if (!finished) { finished = true; done(v); } };
    const s = sheet('Who is your commander?', () => [
      el('p.quiet', {}, "The list doesn't mark a commander. Pick one, or two for partners."),
      el('div.spread', {}, options.map((i) => el(`button.spread-card${chosen.has(i) ? '.picked' : ''}`, { type: 'button', onclick: () => {
        if (chosen.has(i)) chosen.delete(i); else if (chosen.size < 2) chosen.add(i);
        s.refresh();
      } }, cardImage(tableCard(entries[i], found[i]).img, entries[i].name), el('span.card-name', {}, entries[i].name)))),
      el('div.row.end', {},
        el('button.pill.ghost', { type: 'button', onclick: () => finish([]) }, 'No commander'),
        el('button.pill.strong', { type: 'button', disabled: !chosen.size, onclick: () => finish([...chosen]) }, 'Use this')),
    ], { wide: true });
    // Closing the sheet another way counts as no commander.
    const box = s.box;
    new MutationObserver((_, o) => { if (!box.isConnected) { o.disconnect(); finish([]); } }).observe(box.parentNode, { childList: true });
  });
}

// ---------- One deck's options ----------
export function deckOptions(id, after = () => {}) {
  const d = deck(id);
  if (!d) return;
  sheet(d.name, () => [
    el('div.menu-grid', {},
      el('button.tile', { type: 'button', onclick: () => renameDeck(id, after) }, el('b', {}, 'Rename')),
      el('button.tile', { type: 'button', onclick: () => importSheet({ id, after }) }, el('b', {}, 'Edit list'), el('small', {}, 'Paste a new version')),
      el('button.tile', { type: 'button', onclick: () => artSheet(id) }, el('b', {}, 'Card art'), el('small', {}, 'Your own pictures')),
      el('button.tile', { type: 'button', onclick: () => backSheet(id, after) }, el('b', {}, 'Card back'), el('small', {}, d.cardBack ? 'Custom' : 'Official')),
      el('button.tile.warn', { type: 'button', onclick: () => {
        sheet(`Delete ${d.name}?`, () => [el('p', {}, 'It will be gone from this device.'), el('div.row.end', {},
          el('button.pill.ghost', { type: 'button', onclick: closeSheet }, 'Keep it'),
          el('button.pill.danger', { type: 'button', onclick: () => { forgetDeck(id); closeSheet(); after(); } }, 'Delete'))]);
      } }, el('b', {}, 'Delete'))),
  ]);
}

function renameDeck(id, after) {
  sheet('Rename deck', () => {
    const input = el('input', { value: deck(id).name, maxlength: 60 });
    const go = () => { const n = input.value.trim(); if (n) changeDeck(id, (d) => { d.name = n; }); closeSheet(); after(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    setTimeout(() => input.focus(), 50);
    return [input, el('div.row.end', {}, el('button.pill.strong', { type: 'button', onclick: go }, 'Save'))];
  });
}

function backSheet(id, after) {
  sheet('Card back', () => {
    const d = deck(id);
    return [
      el('div.back-preview', {}, cardImage(d.cardBack || OFFICIAL_BACK, 'Card back')),
      el('p.quiet', {}, 'Everyone sees this back on your library and face-down cards.'),
      el('div.row', {},
        el('button.pill.strong', { type: 'button', onclick: async () => {
          const [file] = await choosePictures(false);
          if (!file) return;
          try {
            const url = await asDataUrl(await cardPicture(file, 140 * 1024));
            saveDeck({ id, cardBack: url });
            backSheet(id, after);
            after();
          } catch (e) { toast(e.message); }
        } }, 'Choose a picture'),
        d.cardBack ? el('button.pill.ghost', { type: 'button', onclick: () => { saveDeck({ id, cardBack: null }); changeDeck(id, (x) => { delete x.cardBack; }); backSheet(id, after); after(); } }, 'Use the official back') : null),
    ];
  });
}

// ---------- Custom card art ----------
const looseFile = (s) => s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[_-]+/g, ' ').replace(/[^a-z0-9' ]/g, '').replace(/\s+/g, ' ').trim();
const looseCard = (s) => looseFile(s.replace(/\s*\(.*\)$/, ''));

async function setArt(id, name, secondFace, file) {
  const blob = await cardPicture(file);
  const artId = newArtId();
  await writeArt(artId, blob);
  changeDeck(id, (d) => { d.art = { ...(d.art || {}), [artKey(name, secondFace)]: artId }; });
}

export function artSheet(id) {
  const unique = () => {
    const d = deck(id);
    const seen = new Map();
    for (const c of d.cards) if (!seen.has(c.name)) seen.set(c.name, c);
    return [...seen.values()];
  };
  let unmatched = [];
  const s = sheet('Card art', () => {
    const d = deck(id);
    const tiles = unique().flatMap((c) => {
      const faces = [false, ...(c.back ? [true] : [])];
      return faces.map((second) => {
        const has = d.art?.[artKey(c.name, second)];
        const img = cardImage('', c.name);
        deckFaceUrl(c, { art: d.art?.[artKey(c.name)], artBack: d.art?.[artKey(c.name, true)] }, second).then((u) => { if (u) img.src = u; });
        return el(`div.art-tile${has ? '.custom' : ''}`, {},
          el('button.spread-card', { type: 'button', title: c.name, onclick: async () => {
            const [file] = await choosePictures(false);
            if (!file) return;
            try { await setArt(id, c.name, second, file); s.refresh(); } catch (e) { toast(e.message); }
          } }, img, el('span.card-name', {}, c.name)),
          el('small', {}, second ? 'Back face' : has ? 'Yours' : 'Scryfall'),
          has ? el('button.link', { type: 'button', onclick: () => { changeDeck(id, (x) => { delete x.art[artKey(c.name, second)]; }); tidyArt(); s.refresh(); } }, 'Reset') : null);
      });
    });
    return [
      el('p.quiet', {}, 'Tap a card to give it your own picture, or add many at once: pictures named after their cards (like "Sol Ring.jpg") find their cards by themselves.'),
      el('div.row', {}, el('button.pill.strong', { type: 'button', onclick: async () => {
        const files = await choosePictures(true);
        if (!files.length) return;
        const byName = new Map(unique().map((c) => [looseCard(c.name), c]));
        let matched = 0;
        unmatched = [];
        for (const f of files) {
          const key = looseFile(f.name);
          const back = / back$/.test(key);
          const c = byName.get(back ? key.replace(/ back$/, '') : key) || byName.get(key);
          if (!c) { unmatched.push(f); continue; }
          try { await setArt(id, c.name, back && !!c.back, f); matched++; } catch { unmatched.push(f); }
          toast(`Saving pictures… ${matched} of ${files.length}`);
        }
        toast(`${plural(matched, 'picture')} matched.${unmatched.length ? ` Pick cards for the other ${unmatched.length} below.` : ''}`);
        s.refresh();
      } }, 'Add many pictures')),
      unmatched.length ? el('div.unmatched', {}, unmatched.map((f) => el('label.row', {}, el('span', {}, f.name),
        el('select', { onchange: async (e) => {
          const c = unique().find((x) => x.name === e.target.value);
          if (!c) return;
          await setArt(id, c.name, false, f);
          unmatched = unmatched.filter((x) => x !== f);
          s.refresh();
        } }, el('option', { value: '' }, 'Which card?'), unique().map((c) => el('option', { value: c.name }, c.name)))))) : null,
      el('div.spread', {}, tiles),
    ];
  }, { wide: true });
}

