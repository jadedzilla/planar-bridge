// Reads a deck list pasted from any deckbuilder's text export into entries
// { count, name, set, number, commander, finish, group }. No network here,
// so it runs the same in the browser and in tests.

const lower = (s) => String(s || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
const BASIC_LANDS = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes']);
export const isBasicLand = (name) => BASIC_LANDS.has(lower(name).replace(/^snow-covered /, ''));

const HEADINGS = {
  skip: ['sideboard', 'side', 'maybeboard', 'maybe', 'considering', 'tokens', 'attractions', 'stickers', 'planes', 'schemes', 'about'],
  commander: ['commander', 'commanders', 'command zone'],
  deck: ['deck', 'main', 'mainboard', 'main deck', 'companion', 'companions'],
};

// One line of a list, or null if it isn't a card.
function readLine(line, section) {
  let rest = line;
  let count = 1;
  const lead = rest.match(/^(\d+)\s*x?\s+(.+)$/i);
  if (lead) { count = Math.min(99, Math.max(1, Number(lead[1]))); rest = lead[2]; }
  let commander = section === 'commander';
  let finish = '';

  rest = rest.replace(/\s*\*([A-Za-z]+)\*/g, (_, tag) => {
    const t = tag.toUpperCase();
    if (t === 'CMDR') commander = true;
    else if (t === 'F' || t === 'FOIL') finish ||= 'foil';
    else if (t === 'E' || t === 'ETCHED') finish = 'etched';
    return '';
  });
  rest = rest.replace(/\s*[[(]\s*(foil[\s-]*etched|etched(?:[\s-]*foil)?|foil)\s*[\])]/gi, (_, f) => {
    finish = /etched/i.test(f) ? 'etched' : finish || 'foil';
    return '';
  });
  // Archidekt categories: "[Commander{top}]", "[Maybeboard{noDeck}]".
  const category = rest.match(/\s+\[([^\]]*)\]\s*$/);
  if (category) {
    if (/\b(sideboard|maybeboard|considering)\b|\{nodeck\}/i.test(category[1])) return null;
    if (/\bcommander\b/i.test(category[1])) commander = true;
    rest = rest.slice(0, category.index);
  }
  if (/\s#\s*!?commander\b/i.test(rest)) commander = true; // Deckstats
  rest = rest.replace(/\s+#.*$/, '').replace(/\s*\^[^^]*\^\s*$/, '');

  let set = null;
  let number = null;
  const before = rest.match(/^\[([A-Za-z0-9]{2,6})(?:[#:]([A-Za-z0-9★-]+))?\]\s+(.+)$/); // "[2XM#213] Sol Ring"
  const after = !before && rest.match(/^(.*?)\s+\(([A-Za-z0-9]{2,6})\)\s*([A-Za-z0-9★-]+)?\s*$/); // "Sol Ring (C21) 263"
  if (before) { set = before[1].toLowerCase(); number = before[2] || null; rest = before[3]; }
  if (after) { set = after[2].toLowerCase(); number = after[3] || null; rest = after[1]; }
  // Moxfield writes Rooms with one slash; Scryfall names two-part cards with two.
  const name = rest.trim().replace(/\s+\/\/?\s+/, ' // ');
  return name ? { count, name, set, number, commander, finish } : null;
}

export function readDeckList(text) {
  const entries = [];
  let section = 'deck';
  let group = 0;
  let blank = false;
  let headed = false;

  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      blank = true;
      if (section === 'commander' && entries.some((e) => e.commander)) section = 'deck'; // ManaBox
      continue;
    }
    const head = lower(line).replace(/^(\/\/|#)\s*/, '').replace(/\s*\(\d+\)$/, '').replace(/[:\s]+$/, '');
    const heading = Object.keys(HEADINGS).find((k) => HEADINGS[k].includes(head));
    if (heading) { section = heading; headed = true; continue; }
    if (/^(\/\/|#)/.test(line)) continue;
    if (/^[a-z][a-z' -]*\(\d+\)$/i.test(line)) { section = 'deck'; headed = true; continue; } // "Creatures (30)"
    if (section === 'skip' || /^sb:/i.test(line)) continue;
    if (blank && entries.length) group++;
    blank = false;
    const e = readLine(line, section);
    if (e) entries.push({ ...e, group });
  }

  // MTGO-style lists: the deck, a blank line, then a sideboard of up to 15.
  // In a Commander list that last little group is the commander, so keep it.
  const groups = [...new Set(entries.map((e) => e.group))];
  if (!headed && groups.length === 2) {
    const size = (g) => entries.filter((e) => e.group === g).reduce((n, e) => n + e.count, 0);
    const main = size(groups[0]);
    const side = size(groups[1]);
    const commanderGroup = entries.filter((e) => e.group === groups[1]).length <= 2 && main + side >= 95 && main + side <= 102;
    if (main >= 40 && side <= 15 && !commanderGroup) return entries.filter((e) => e.group === groups[0]);
  }
  return entries;
}

// ---- Finding the commander when the list doesn't say ----
export function couldLead(card) {
  if (!card) return false;
  const type = card.type_line || card.card_faces?.[0]?.type_line || '';
  const front = type.split('//')[0];
  const rules = [card.oracle_text, ...(card.card_faces || []).map((f) => f.oracle_text)].join('\n');
  return (/legendary/i.test(front) && /creature/i.test(front)) || /\bbackground\b/i.test(type) || /can be your commander/i.test(rules);
}

function singletonHundred(entries, cards) {
  const total = entries.reduce((n, e) => n + e.count, 0);
  return total >= 95 && total <= 102
    && entries.every((e, i) => e.count === 1 || isBasicLand(e.name) || /any number of cards named/i.test(cards[i]?.oracle_text || ''));
}

// { sure: [i] } when the layout gives it away, { ask: [i...] } to let the player
// pick, or null when the list already says or isn't a Commander deck.
export function guessCommanders(entries, cards) {
  if (entries.some((e) => e.commander) || !singletonHundred(entries, cards)) return null;
  const options = entries.map((_, i) => i).filter((i) => couldLead(cards[i]));
  if (!options.length) return null;
  const groups = [...new Set(entries.map((e) => e.group))];
  if (groups.length > 1) {
    for (const g of [groups[groups.length - 1], groups[0]]) {
      const members = entries.map((_, i) => i).filter((i) => entries[i].group === g);
      if (members.length <= 2 && members.every((i) => options.includes(i))) return { sure: members };
    }
  }
  return { ask: options };
}

export function nameForDeck(text, cards, howManyAlready) {
  const leaders = [...new Set(cards.filter((c) => c.commander).map((c) => c.name.replace(/\s*\(.*\)$/, '').split(' // ')[0]))];
  if (leaders.length) return leaders.join(' & ');
  const first = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const named = first.match(/^(?:\/\/|#)\s*(?:name\s*:\s*)?(.+)$/i);
  return named ? named[1].slice(0, 60) : `Deck ${howManyAlready + 1}`;
}
