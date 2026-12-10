// Card data and pictures come from Scryfall's public API.
// https://scryfall.com/docs/api: at most 75 cards per collection request,
// and roughly ten requests a second, so we pause between calls.

import { norm, sleep } from './util.js';

const API = 'https://api.scryfall.com';
export const OFFICIAL_BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';

async function getJson(url, body) {
  const res = await fetch(url, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) }
    : { headers: { Accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Scryfall answered ${res.status}`);
  return res.json();
}

// Every name a list might use for a printing: the real name, each face,
// and printed alternate names (Godzilla series names and the like).
function namesOf(card) {
  const names = [card.name, card.flavor_name, card.printed_name];
  for (const f of card.card_faces || []) names.push(f.name, f.flavor_name, f.printed_name);
  return names.filter(Boolean).map(norm);
}
export function cardMatches(card, wanted) {
  const w = norm(wanted);
  return namesOf(card).includes(w) || norm(card.name).startsWith(w.split(' // ')[0] + ' //');
}

export function imagesOf(card) {
  if (card.image_uris) return { img: card.image_uris.normal || '', back: '' };
  const [a, b] = card.card_faces || [];
  if (a?.image_uris) return { img: a.image_uris.normal || '', back: b?.image_uris?.normal || '' };
  return { img: '', back: '' };
}

// Last try for one name: a search over every printing, keeping only an exact name match.
async function lookupOne(name) {
  const quoted = name.replace(/"/g, '');
  for (const q of [`!"${quoted}" unique:prints include:extras`, `"${quoted}" unique:prints include:extras`]) {
    const data = await getJson(`${API}/cards/search?q=${encodeURIComponent(q)}`);
    await sleep(120);
    const hit = data?.data?.find((c) => cardMatches(c, name));
    if (hit) return hit;
  }
  const fuzzy = await getJson(`${API}/cards/named?fuzzy=${encodeURIComponent(name)}`);
  await sleep(120);
  return fuzzy && cardMatches(fuzzy, name) ? fuzzy : null;
}

// Finds the Scryfall card for every entry. Returns an array lined up with entries.
export async function resolveEntries(entries, progress = () => {}) {
  const found = new Array(entries.length).fill(null);
  const batch = async (items, idOf, pick) => {
    for (let i = 0; i < items.length; i += 75) {
      const chunk = items.slice(i, i + 75);
      const data = await getJson(`${API}/cards/collection`, { identifiers: chunk.map(idOf) });
      for (const item of chunk) {
        const hit = (data?.data || []).find((c) => pick(c, item));
        if (hit) found[item.i] = hit;
      }
      await sleep(110);
    }
  };
  const all = entries.map((e, i) => ({ e, i }));

  // 1. The exact printing when the list gives a set and number, otherwise by name.
  progress('Looking up cards on Scryfall…');
  const exact = all.filter(({ e }) => e.set && e.num);
  await batch(exact, ({ e }) => ({ set: e.set, collector_number: e.num }),
    (c, { e }) => c.set === e.set && String(c.collector_number).toLowerCase() === String(e.num).toLowerCase());
  // 2. Everything else (and printings Scryfall didn't know) by name.
  const byName = all.filter(({ i }) => !found[i]);
  await batch(byName, ({ e }) => (e.set && !e.num ? { name: e.name.split(' // ')[0], set: e.set } : { name: e.name.split(' // ')[0] }),
    (c, { e }) => cardMatches(c, e.name));
  const again = all.filter(({ i }) => !found[i]);
  if (again.some(({ e }) => e.set)) await batch(again, ({ e }) => ({ name: e.name.split(' // ')[0] }), (c, { e }) => cardMatches(c, e.name));
  // 3. Alternate names need a search each.
  const left = all.filter(({ i }) => !found[i]);
  for (const [n, { e, i }] of left.entries()) {
    progress(`Looking up alternate names… ${n + 1} of ${left.length}`);
    found[i] = await lookupOne(e.name);
  }
  return found;
}

// A Scryfall card plus how the list named it, as the card the table uses.
export function tableCard(entry, sc) {
  const { img, back } = imagesOf(sc);
  // Keep the name the player knows it by, with the real name alongside when different.
  const alt = norm(entry.name) !== norm(sc.name) && !norm(sc.name).startsWith(norm(entry.name) + ' //');
  return { name: alt ? `${entry.name} (${sc.name})` : sc.name, img, back, commander: !!entry.commander, finish: entry.finish || '' };
}

// Colour identity in W U B R G order, for older decks saved without it.
export async function colorsOf(deck) {
  const names = [...new Set(deck.cards.map((c) => c.name.replace(/\s*\(([^()]*)\)$/, '').split(' // ')[0]))].slice(0, 300);
  const colors = new Set();
  for (let i = 0; i < names.length; i += 75) {
    const data = await getJson(`${API}/cards/collection`, { identifiers: names.slice(i, i + 75).map((name) => ({ name })) });
    for (const c of data?.data || []) for (const k of c.color_identity || []) colors.add(k);
    await sleep(110);
  }
  return ['W', 'U', 'B', 'R', 'G'].filter((k) => colors.has(k));
}
