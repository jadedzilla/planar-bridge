// Everything kept on this device: saved decks, custom card art, the playmat
// picture, your name and the table you were last sitting at. No accounts.
// (Keys match earlier versions of the app so saved decks carry over.)

import { local, norm } from './util.js';

const DECKS = 'ps:decks';
const PICK = 'ps:deckPick';
const NAME = 'ps:name';
const MAT = 'ps:playmat';
const SESSION = 'pb:session';

// ---- Name and session ----
export const savedName = () => local.getRaw(NAME) || '';
export const saveName = (n) => local.setRaw(NAME, n);
export const savedSession = () => local.get(SESSION);
export const saveSession = (s) => (s ? local.set(SESSION, s) : local.remove(SESSION));

// ---- Playmat picture (a JPEG data URL) ----
export const savedPlaymat = () => local.getRaw(MAT) || '';
export const savePlaymat = (data) => (data ? local.setRaw(MAT, data) : (local.remove(MAT), true));

// ---- Decks ----
// A deck: { id, name, text, cards: [{ name, img, back, commander, finish, qty }],
//           colors: ['W', ...], cardBack: data URL, art: { cardKey: artId }, updated }
export function decks() {
  const list = local.get(DECKS, []);
  return Array.isArray(list) ? list.filter((d) => d && d.id && Array.isArray(d.cards)) : [];
}
export const deckById = (id) => decks().find((d) => d.id === id) || null;
export const deckSize = (d) => d.cards.reduce((n, c) => n + (c.qty || 1), 0);
export const pickedDeckId = () => local.getRaw(PICK) || '';
export const pickDeck = (id) => (id ? local.setRaw(PICK, id) : local.remove(PICK));
export const pickedDeck = () => deckById(pickedDeckId());

function storeDecks(list) {
  if (!local.set(DECKS, list)) throw new Error('This device is out of room for saved decks.');
}

// The same card is kept once with a count, to keep storage small.
export function packCards(cards) {
  const out = [];
  const seen = new Map();
  for (const c of cards) {
    const key = [c.name, c.img, c.back, c.commander ? 1 : 0, c.finish || ''].join('|');
    const hit = seen.get(key);
    if (hit) { hit.qty++; continue; }
    const e = { name: c.name, img: c.img || '', back: c.back || '', commander: !!c.commander, qty: 1 };
    if (c.finish) e.finish = c.finish;
    seen.set(key, e);
    out.push(e);
  }
  return out;
}

// One entry per physical card, each carrying the ids of its custom art.
export function unpackCards(deck) {
  const out = [];
  for (const c of deck.cards) {
    const art = artFor(deck, c);
    for (let i = 0; i < (c.qty || 1); i++) out.push({ name: c.name, img: c.img, back: c.back, commander: !!c.commander, finish: c.finish || '', ...art });
  }
  return out;
}

export function saveDeck({ id, name, text, cards, colors, cardBack }) {
  const list = decks();
  const old = list.find((d) => d.id === id);
  const deck = {
    id: id || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(name || 'Deck').slice(0, 60),
    text: text ?? old?.text ?? '',
    cards: cards ? packCards(cards) : old.cards,
    colors: colors ?? old?.colors ?? null,
    updated: Date.now(),
  };
  const back = cardBack === undefined ? old?.cardBack : cardBack;
  if (back) deck.cardBack = back;
  if (old?.art) deck.art = old.art;
  if (old) list[list.indexOf(old)] = deck; else list.push(deck);
  storeDecks(list);
  return deck;
}

export function updateDeck(id, change) {
  const list = decks();
  const d = list.find((x) => x.id === id);
  if (!d) return null;
  change(d);
  storeDecks(list);
  return d;
}

export function deleteDeck(id) {
  storeDecks(decks().filter((d) => d.id !== id));
  if (pickedDeckId() === id) pickDeck('');
  pruneArt();
}

// ---- Custom card art ----
// Pictures live in IndexedDB (far more room than local storage). A deck maps
// each card name (plus " //back" for a double-faced card's second face) to an
// art id, so art survives editing the deck list.
export const artKey = (name, second) => norm(name) + (second ? ' //back' : '');
export function artFor(deck, c) {
  const out = {};
  const art = deck.art || {};
  if (art[artKey(c.name)]) out.art = art[artKey(c.name)];
  if (c.back && art[artKey(c.name, true)]) out.artBack = art[artKey(c.name, true)];
  return out;
}
export const newArtId = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((ok, fail) => {
      const req = indexedDB.open('planar-bridge', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('art');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}
async function artStore(mode, fn) {
  const d = await db();
  return new Promise((ok, fail) => {
    const tx = d.transaction('art', mode);
    const req = fn(tx.objectStore('art'));
    tx.oncomplete = () => ok(req && req.result);
    tx.onerror = tx.onabort = () => fail(tx.error);
  });
}
export const getArt = (id) => artStore('readonly', (s) => s.get(id)).catch(() => null);
export const putArt = (id, blob) => artStore('readwrite', (s) => s.put(blob, id));

const artUrls = new Map();
export async function artUrl(id) {
  if (artUrls.has(id)) return artUrls.get(id);
  const blob = await getArt(id);
  if (!blob) return '';
  const u = URL.createObjectURL(blob);
  artUrls.set(id, u);
  return u;
}

export async function pruneArt() {
  const used = new Set(decks().flatMap((d) => Object.values(d.art || {})));
  try {
    const keys = (await artStore('readonly', (s) => s.getAllKeys())) || [];
    const gone = keys.filter((k) => !used.has(k));
    if (gone.length) await artStore('readwrite', (s) => { for (const k of gone) s.delete(k); });
  } catch { /* storage unavailable: nothing to tidy */ }
}
