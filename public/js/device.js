// What this device remembers: saved decks, custom card art, the playmat
// picture, your name and the table you're sitting at. No accounts.
// Keys are the same as earlier versions, so saved decks carry over.

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { if (v == null || v === '') localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch { return false; } };
const loose = (s) => String(s || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();

export const myName = () => get('ps:name') || '';
export const setMyName = (n) => set('ps:name', n);
export const myPlaymat = () => get('ps:playmat') || '';
export const setMyPlaymat = (dataUrl) => set('ps:playmat', dataUrl);
export const mySeat = () => { try { return JSON.parse(get('pb:seat')); } catch { return null; } };
export const setMySeat = (s) => set('pb:seat', s ? JSON.stringify(s) : null);
export const drawerOpen = () => get('ps:decksOpen') !== 'false';
export const setDrawerOpen = (open) => set('ps:decksOpen', String(!!open));

// ---- Decks ----
// { id, name, text, cards: [{ name, img, back, commander, finish, qty }], colors, cardBack, art, updated }
export function decks() {
  try {
    const list = JSON.parse(get('ps:decks') || '[]');
    return Array.isArray(list) ? list.filter((d) => d?.id && Array.isArray(d.cards)) : [];
  } catch { return []; }
}
const keepDecks = (list) => { if (!set('ps:decks', JSON.stringify(list))) throw new Error('This device is out of room for saved decks.'); };
export const deck = (id) => decks().find((d) => d.id === id) || null;
export const deckSize = (d) => d.cards.reduce((n, c) => n + (c.qty || 1), 0);
export const chosenDeckId = () => get('ps:deckPick') || '';
export const chooseDeck = (id) => set('ps:deckPick', id || null);
export const chosenDeck = () => deck(chosenDeckId());

export function saveDeck({ id, name, text, cards, colors, cardBack }) {
  const list = decks();
  const old = list.find((d) => d.id === id);
  const packed = [];
  if (cards) {
    const seen = new Map();
    for (const c of cards) {
      const key = [c.name, c.img, c.back, c.commander ? 1 : 0, c.finish || ''].join('|');
      if (seen.has(key)) { seen.get(key).qty++; continue; }
      const e = { name: c.name, img: c.img || '', back: c.back || '', commander: !!c.commander, qty: 1, ...(c.finish ? { finish: c.finish } : {}) };
      seen.set(key, e);
      packed.push(e);
    }
  }
  const d = {
    id: id || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(name || old?.name || 'Deck').slice(0, 60),
    text: text ?? old?.text ?? '',
    cards: cards ? packed : old.cards,
    colors: colors ?? old?.colors ?? null,
    updated: Date.now(),
  };
  const back = cardBack === undefined ? old?.cardBack : cardBack;
  if (back) d.cardBack = back;
  if (old?.art) d.art = old.art;
  if (old) list[list.indexOf(old)] = d; else list.push(d);
  keepDecks(list);
  return d;
}

export function changeDeck(id, fn) {
  const list = decks();
  const d = list.find((x) => x.id === id);
  if (!d) return null;
  fn(d);
  keepDecks(list);
  return d;
}

export function forgetDeck(id) {
  keepDecks(decks().filter((d) => d.id !== id));
  if (chosenDeckId() === id) chooseDeck(null);
  tidyArt();
}

// Every physical card in a deck, each with the ids of its custom art.
export function cardsOf(d) {
  const out = [];
  for (const c of d.cards) {
    const art = artIds(d, c);
    for (let i = 0; i < (c.qty || 1); i++) out.push({ name: c.name, img: c.img, back: c.back, commander: !!c.commander, finish: c.finish || '', ...art });
  }
  return out;
}

// ---- Custom card art (IndexedDB; a deck maps card names to art ids) ----
export const artKey = (name, secondFace) => loose(name) + (secondFace ? ' //back' : '');
export function artIds(d, c) {
  const art = d.art || {};
  const out = {};
  if (art[artKey(c.name)]) out.art = art[artKey(c.name)];
  if (c.back && art[artKey(c.name, true)]) out.artBack = art[artKey(c.name, true)];
  return out;
}
export const newArtId = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let opening = null;
function artDb() {
  opening ||= new Promise((ok, fail) => {
    const req = indexedDB.open('planar-bridge', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('art');
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  opening.catch(() => { opening = null; });
  return opening;
}
async function withArt(mode, fn) {
  const db = await artDb();
  return new Promise((ok, fail) => {
    const tx = db.transaction('art', mode);
    const req = fn(tx.objectStore('art'));
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => fail(tx.error);
  });
}
export const readArt = (id) => withArt('readonly', (s) => s.get(id)).catch(() => null);
export const writeArt = (id, blob) => withArt('readwrite', (s) => s.put(blob, id));
const urls = new Map();
export async function artUrl(id) {
  if (!urls.has(id)) {
    const blob = await readArt(id);
    if (!blob) return '';
    urls.set(id, URL.createObjectURL(blob));
  }
  return urls.get(id);
}
export async function tidyArt() {
  const used = new Set(decks().flatMap((d) => Object.values(d.art || {})));
  try {
    const keys = (await withArt('readonly', (s) => s.getAllKeys())) || [];
    const unused = keys.filter((k) => !used.has(k));
    if (unused.length) await withArt('readwrite', (s) => unused.forEach((k) => s.delete(k)));
  } catch { /* storage unavailable */ }
}
