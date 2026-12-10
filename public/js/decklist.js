// Reads a pasted deck list from any of the usual deckbuilders (Moxfield,
// Archidekt, MTG Arena, MTGO, MTGGoldfish, TappedOut, Deckstats, ManaBox,
// Deckbox, EDHREC, Scryfall) into entries:
//   { qty, name, set, num, commander, finish, block }
// No network here, so it runs the same in the browser and in tests.

const SIDE_HEADINGS = ['sideboard', 'side', 'maybeboard', 'maybe', 'considering', 'tokens', 'attractions', 'stickers', 'planes', 'schemes', 'about'];
const COMMANDER_HEADINGS = ['commander', 'commanders', 'command zone'];
const MAIN_HEADINGS = ['deck', 'main', 'mainboard', 'main deck', 'companion', 'companions'];
export const BASICS = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes']);

const lower = (s) => String(s || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
export const isBasic = (name) => BASICS.has(lower(name).replace(/^snow-covered /, ''));

export function parseDeckList(text) {
  const out = [];
  let section = 'main';
  let block = 0;
  let gap = false;
  let sawHeading = false;

  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      gap = true;
      // ManaBox: a blank line after the commander section starts the main deck.
      if (section === 'commander' && out.some((e) => e.commander)) section = 'main';
      continue;
    }
    // Headings: "Sideboard", "SIDEBOARD:", "// Commander", "Commander (1)".
    const isComment = /^(\/\/|#)/.test(line);
    const head = lower(line).replace(/^(\/\/|#)\s*/, '').replace(/\s*\(\d+\)$/, '').replace(/[:\s]+$/, '');
    if (SIDE_HEADINGS.includes(head)) { section = 'side'; sawHeading = true; continue; }
    if (COMMANDER_HEADINGS.includes(head)) { section = 'commander'; sawHeading = true; continue; }
    if (MAIN_HEADINGS.includes(head)) { section = 'main'; sawHeading = true; continue; }
    if (isComment) continue;
    // Category headings copied from a deck page, like "Creatures (30)".
    if (/^[a-z][a-z' -]*\(\d+\)$/i.test(line)) { section = 'main'; sawHeading = true; continue; }
    if (/^sb:/i.test(line) || section === 'side') continue;
    // MTG Arena's "Name My deck" line under About is skipped above; a bare "Name ..." is not a card.
    if (gap && out.length) block++;
    gap = false;

    let rest = line;
    let qty = 1;
    const q = rest.match(/^(\d+)\s*x?\s+(.+)$/i);
    if (q) { qty = Math.max(1, Math.min(99, parseInt(q[1], 10))); rest = q[2]; }
    let commander = section === 'commander';
    let finish = '';

    // Tags after the name: *CMDR*, *F* (foil), *E* (etched).
    rest = rest.replace(/\s*\*([A-Za-z]+)\*/g, (_, tag) => {
      const t = tag.toUpperCase();
      if (t === 'CMDR') commander = true;
      else if (t === 'F' || t === 'FOIL') finish = finish || 'foil';
      else if (t === 'E' || t === 'ETCHED') finish = 'etched';
      return '';
    });
    // Written-out finishes: (Foil), [Etched], (Foil Etched).
    rest = rest.replace(/\s*[[(]\s*(foil[\s-]*etched|etched(?:[\s-]*foil)?|foil)\s*[\])]/gi, (_, f) => {
      finish = /etched/i.test(f) ? 'etched' : finish || 'foil';
      return '';
    });
    // Archidekt categories at the end: [Commander{top}], [Maybeboard{noDeck}].
    const cat = rest.match(/\s+\[([^\]]*)\]\s*$/);
    if (cat) {
      if (/\b(sideboard|maybeboard|considering)\b|\{nodeck\}/i.test(cat[1])) continue;
      if (/\bcommander\b/i.test(cat[1])) commander = true;
      rest = rest.slice(0, cat.index);
    }
    // Deckstats marks the commander with a comment: "# !Commander".
    if (/\s#\s*!?commander\b/i.test(rest)) commander = true;
    rest = rest.replace(/\s+#.*$/, '');
    // Archidekt colour tags like ^Have,#37FF00^.
    rest = rest.replace(/\s*\^[^^]*\^\s*$/, '');

    let set = null;
    let num = null;
    // Deckstats puts the set first: "[M19] Sol Ring", "[2XM#213] Sol Ring".
    const pre = rest.match(/^\[([A-Za-z0-9]{2,6})(?:[#:]([A-Za-z0-9★-]+))?\]\s+(.+)$/);
    if (pre) {
      set = pre[1].toLowerCase();
      num = pre[2] || null;
      rest = pre[3];
    } else {
      // "Sol Ring (C21) 263", "Sol Ring (C21)".
      const post = rest.match(/^(.*?)\s+\(([A-Za-z0-9]{2,6})\)\s*([A-Za-z0-9★-]+)?\s*$/);
      if (post) { rest = post[1]; set = post[2].toLowerCase(); num = post[3] || null; }
    }
    // Moxfield writes Rooms with one slash; Scryfall names two-part cards with two.
    const name = rest.trim().replace(/\s+\/\/?\s+/, ' // ');
    if (name) out.push({ qty, name, set, num, commander, finish, block });
  }

  // MTGO-style lists have no headings: main deck, a blank line, then up to 15
  // sideboard cards. In a Commander deck that last little block is the
  // commander instead, so keep it when the whole list comes to about 100.
  const blocks = [...new Set(out.map((e) => e.block))];
  if (!sawHeading && blocks.length === 2) {
    const count = (b) => out.filter((e) => e.block === b).reduce((n, e) => n + e.qty, 0);
    const main = count(blocks[0]);
    const side = count(blocks[1]);
    const lastLines = out.filter((e) => e.block === blocks[1]).length;
    const commanderBlock = lastLines <= 2 && main + side >= 95 && main + side <= 102;
    if (main >= 40 && side <= 15 && !commanderBlock) return out.filter((e) => e.block === blocks[0]);
  }
  return out;
}

// ---- Which card is the commander? ----
// Some exports (Moxfield's text export among them) don't say. `cards[i]` is
// the Scryfall card for entries[i] (or missing).
export function canBeCommander(sc) {
  if (!sc) return false;
  const type = sc.type_line || sc.card_faces?.[0]?.type_line || '';
  const front = type.split('//')[0];
  const rules = [sc.oracle_text, ...(sc.card_faces || []).map((f) => f.oracle_text)].join('\n');
  return (/legendary/i.test(front) && /creature/i.test(front)) || /\bbackground\b/i.test(type) || /can be your commander/i.test(rules);
}

export function looksLikeCommanderDeck(entries, cards) {
  const total = entries.reduce((n, e) => n + e.qty, 0);
  if (total < 95 || total > 102) return false;
  return entries.every((e, i) => e.qty === 1 || isBasic(e.name) || /any number of cards named/i.test(cards[i]?.oracle_text || ''));
}

// Returns { sure: [entry indexes] } when the list's layout gives the commander
// away, { ask: [candidates] } when the player has to pick, or null when the
// list already marks one or isn't a Commander deck.
export function findCommanders(entries, cards) {
  if (entries.some((e) => e.commander)) return null;
  if (!looksLikeCommanderDeck(entries, cards)) return null;
  const candidates = entries.map((_, i) => i).filter((i) => canBeCommander(cards[i]));
  if (!candidates.length) return null;
  // One or two possible commanders set apart by a blank line, at the end or the start.
  const blocks = [...new Set(entries.map((e) => e.block))];
  if (blocks.length > 1) {
    for (const b of [blocks[blocks.length - 1], blocks[0]]) {
      const inBlock = entries.map((_, i) => i).filter((i) => entries[i].block === b);
      if (inBlock.length <= 2 && inBlock.every((i) => candidates.includes(i))) return { sure: inBlock };
    }
  }
  return { ask: candidates };
}

// A name for a freshly imported deck: its commander(s), a "// Name" first line, or a number.
export function guessDeckName(text, cards, count) {
  const commanders = [...new Set(cards.filter((c) => c.commander).map((c) => c.name.replace(/\s*\(.*\)$/, '').split(' // ')[0]))];
  if (commanders.length) return commanders.join(' & ');
  const first = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const m = first.match(/^(?:\/\/|#)\s*(?:name\s*:\s*)?(.+)$/i) || first.match(/^name\s+(.+)$/i);
  if (m) return m[1].slice(0, 60);
  return `Deck ${count + 1}`;
}
