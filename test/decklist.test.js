import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDeckList, guessCommanders, nameForDeck } from '../public/js/decklist.js';

test('Arena export: sections, set codes, sideboard left out', () => {
  const list = readDeckList('About\nName Burn\n\nCommander\n1 Krenko, Mob Boss (RVR) 112\n\nDeck\n4 Lightning Bolt (2X2) 117\n20 Mountain\n\nSideboard\n2 Shatter');
  assert.deepEqual(list.map((e) => `${e.count} ${e.name}`), ['1 Krenko, Mob Boss', '4 Lightning Bolt', '20 Mountain']);
  assert.equal(list[0].commander, true);
  assert.deepEqual([list[1].set, list[1].number], ['2x2', '117']);
});

test('foil tags, rooms and "1x"', () => {
  const list = readDeckList('1x Sol Ring *F*\n1 Arcane Signet *E*\n1 Dazzling Theater / Prop Room\n2 Island (Foil)');
  assert.deepEqual(list.map((e) => e.finish), ['foil', 'etched', '', 'foil']);
  assert.equal(list[2].name, 'Dazzling Theater // Prop Room');
});

test('Archidekt categories and Deckstats markers', () => {
  const list = readDeckList("1x Atraxa, Praetors' Voice (2x2) 190 [Commander{top}]\n1x Sol Ring [Ramp]\n1x Lotus Petal [Maybeboard{noDeck}]\n1 [M19] Llanowar Elves\n1 Meren of Clan Nel Toth # !Commander");
  assert.deepEqual(list.map((e) => e.name), ["Atraxa, Praetors' Voice", 'Sol Ring', 'Llanowar Elves', 'Meren of Clan Nel Toth']);
  assert.deepEqual(list.map((e) => e.commander), [true, false, false, true]);
});

test('MTGO sideboards are dropped but a commander at the end is kept', () => {
  const sixty = Array.from({ length: 15 }, (_, i) => `4 Card ${i}`).join('\n');
  assert.equal(readDeckList(`${sixty}\n\n3 Side`).reduce((n, e) => n + e.count, 0), 60);
  const ninetyNine = Array.from({ length: 99 }, (_, i) => `1 Card ${i}`).join('\n');
  const entries = readDeckList(`${ninetyNine}\n\n1 Miku, Hatsune Diva`);
  const cards = entries.map((e) => ({ type_line: e.name.startsWith('Miku') ? 'Legendary Creature — Bard' : 'Instant' }));
  assert.deepEqual(guessCommanders(entries, cards), { sure: [99] });
});

test('with nothing marked, every possible commander is offered', () => {
  const entries = readDeckList(Array.from({ length: 100 }, (_, i) => `1 Card ${i}`).join('\n'));
  const cards = entries.map((_, i) => ({ type_line: i === 3 || i === 50 ? 'Legendary Creature — Elf' : 'Sorcery' }));
  assert.deepEqual(guessCommanders(entries, cards), { ask: [3, 50] });
});

test('deck names', () => {
  assert.equal(nameForDeck('', [{ name: 'Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel', commander: true }], 0), 'Sephiroth, Fabled SOLDIER');
  assert.equal(nameForDeck('// Mono red\n4 Bolt', [], 2), 'Mono red');
  assert.equal(nameForDeck('4 Bolt', [], 2), 'Deck 3');
});
