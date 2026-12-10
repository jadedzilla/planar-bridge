import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDeckList, findCommanders, guessDeckName } from '../public/js/decklist.js';

const names = (list) => list.map((e) => `${e.qty} ${e.name}`);

test('Arena export with sections and set codes', () => {
  const list = parseDeckList(`About\nName Burn\n\nCommander\n1 Krenko, Mob Boss (RVR) 112\n\nDeck\n4 Lightning Bolt (2X2) 117\n20 Mountain (FDN) 279\n\nSideboard\n2 Smash to Smithereens (ORI) 163`);
  assert.deepEqual(names(list), ['1 Krenko, Mob Boss', '4 Lightning Bolt', '20 Mountain']);
  assert.equal(list[0].commander, true);
  assert.equal(list[1].set, '2x2');
  assert.equal(list[1].num, '117');
});

test('foil tags, Moxfield rooms and quantities with x', () => {
  const list = parseDeckList('1x Sol Ring *F*\n1 Arcane Signet *E*\n1 Dazzling Theater / Prop Room\n2 Island (Foil)');
  assert.deepEqual(list.map((e) => e.finish), ['foil', 'etched', '', 'foil']);
  assert.equal(list[2].name, 'Dazzling Theater // Prop Room');
  assert.equal(list[0].qty, 1);
});

test('Archidekt categories and Deckstats markers', () => {
  const list = parseDeckList('1x Atraxa, Praetors\' Voice (2x2) 190 [Commander{top}]\n1x Sol Ring [Ramp]\n1x Lotus Petal [Maybeboard{noDeck}]\n1 [M19] Llanowar Elves\n1 Meren of Clan Nel Toth # !Commander');
  assert.deepEqual(list.map((e) => e.name), ["Atraxa, Praetors' Voice", 'Sol Ring', 'Llanowar Elves', 'Meren of Clan Nel Toth']);
  assert.deepEqual(list.map((e) => e.commander), [true, false, false, true]);
  assert.equal(list[2].set, 'm19');
});

test('MTGO lists drop the sideboard block', () => {
  const main = Array.from({ length: 15 }, (_, i) => `4 Card ${i}`).join('\n');
  const list = parseDeckList(`${main}\n\n3 Side A\n2 Side B`);
  assert.equal(list.reduce((n, e) => n + e.qty, 0), 60);
});

test('a Commander list keeps its last little block, and it counts as the commander', () => {
  const main = Array.from({ length: 99 }, (_, i) => `1 Card ${i}`).join('\n');
  const entries = parseDeckList(`${main}\n\n1 Miku, Hatsune Diva`);
  assert.equal(entries.length, 100);
  const cards = entries.map((e) => (e.name.startsWith('Miku') ? { type_line: 'Legendary Creature — Human Bard' } : { type_line: 'Instant' }));
  assert.deepEqual(findCommanders(entries, cards), { sure: [99] });
});

test('when nothing marks the commander, the legends are offered', () => {
  const entries = parseDeckList(Array.from({ length: 100 }, (_, i) => `1 Card ${i}`).join('\n'));
  const cards = entries.map((_, i) => ({ type_line: i === 3 || i === 50 ? 'Legendary Creature — Elf' : 'Sorcery' }));
  assert.deepEqual(findCommanders(entries, cards), { ask: [3, 50] });
});

test('deck names come from the commander or a comment', () => {
  assert.equal(guessDeckName('', [{ name: 'Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel', commander: true }], 0), 'Sephiroth, Fabled SOLDIER');
  assert.equal(guessDeckName('// Mono red\n4 Bolt', [], 2), 'Mono red');
  assert.equal(guessDeckName('4 Bolt', [], 2), 'Deck 3');
});
