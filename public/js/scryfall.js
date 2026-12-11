// Card data and pictures from Scryfall (https://scryfall.com/docs/api):
// up to 75 cards per collection request, with short pauses between calls.

const API = 'https://api.scryfall.com';
export const OFFICIAL_BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const loose = (s) => String(s || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();

async function ask(url, body) {
  const res = await fetch(url, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) }
    : { headers: { Accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Scryfall answered ${res.status}`);
  return res.json();
}

// The names a list might use for a printing, alternate (flavor) names included.
function names(card) {
  const all = [card.name, card.flavor_name, card.printed_name];
  for (const f of card.card_faces || []) all.push(f.name, f.flavor_name, f.printed_name);
  return all.filter(Boolean).map(loose);
}
const sameCard = (card, wanted) => names(card).includes(loose(wanted)) || loose(card.name).startsWith(loose(wanted).split(' // ')[0] + ' //');
const firstFace = (name) => name.split(' // ')[0];

async function searchOne(name) {
  const q = name.replace(/"/g, '');
  for (const query of [`!"${q}" unique:prints include:extras`, `"${q}" unique:prints include:extras`]) {
    const found = await ask(`${API}/cards/search?q=${encodeURIComponent(query)}`);
    await pause(120);
    const hit = found?.data?.find((c) => sameCard(c, name));
    if (hit) return hit;
  }
  const fuzzy = await ask(`${API}/cards/named?fuzzy=${encodeURIComponent(name)}`);
  await pause(120);
  return fuzzy && sameCard(fuzzy, name) ? fuzzy : null;
}

// The Scryfall card for every entry (null where none was found), in order.
export async function lookUp(entries, tell = () => {}) {
  const found = entries.map(() => null);
  const inBatches = async (items, identify, matches) => {
    for (let i = 0; i < items.length; i += 75) {
      const batch = items.slice(i, i + 75);
      const data = await ask(`${API}/cards/collection`, { identifiers: batch.map(identify) });
      for (const item of batch) found[item.i] = (data?.data || []).find((c) => matches(c, item.e)) || found[item.i];
      await pause(110);
    }
  };
  const all = entries.map((e, i) => ({ e, i }));
  const missing = () => all.filter(({ i }) => !found[i]);
  tell('Looking up cards on Scryfall…');
  await inBatches(all.filter(({ e }) => e.set && e.number), ({ e }) => ({ set: e.set, collector_number: e.number }),
    (c, e) => c.set === e.set && String(c.collector_number).toLowerCase() === String(e.number).toLowerCase());
  await inBatches(missing(), ({ e }) => ({ name: firstFace(e.name) }), (c, e) => sameCard(c, e.name));
  const left = missing();
  for (const [n, { e, i }] of left.entries()) {
    tell(`Looking up alternate names… ${n + 1} of ${left.length}`);
    found[i] = await searchOne(e.name);
  }
  return found;
}

export function pictures(card) {
  if (card.image_uris) return { img: card.image_uris.normal || '', back: '' };
  const [a, b] = card.card_faces || [];
  return { img: a?.image_uris?.normal || '', back: b?.image_uris?.normal || '' };
}

// The card as the table uses it, keeping the name the list used if it was an alternate one.
export function tableCard(entry, card) {
  const alt = loose(entry.name) !== loose(card.name) && !loose(card.name).startsWith(loose(entry.name) + ' //');
  return { name: alt ? `${entry.name} (${card.name})` : card.name, ...pictures(card), commander: !!entry.commander, finish: entry.finish || '' };
}

export async function colorIdentity(deck) {
  const list = [...new Set(deck.cards.map((c) => firstFace(c.name.replace(/\s*\(([^()]*)\)$/, ''))))].slice(0, 300);
  const colors = new Set();
  for (let i = 0; i < list.length; i += 75) {
    const data = await ask(`${API}/cards/collection`, { identifiers: list.slice(i, i + 75).map((name) => ({ name })) });
    for (const c of data?.data || []) for (const k of c.color_identity || []) colors.add(k);
    await pause(110);
  }
  return ['W', 'U', 'B', 'R', 'G'].filter((k) => colors.has(k));
}
