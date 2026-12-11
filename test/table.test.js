import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Table } from '../server/table.js';

const pic = (n) => `https://cards.scryfall.io/normal/front/${n}.jpg`;
const deck = (n) => Array.from({ length: n }, (_, i) => ({ name: `Card ${i}`, img: pic(i) }));

function game() {
  const t = new Table('ABCDE', 40);
  const emma = t.sitDown('Emma');
  const ben = t.sitDown('Ben');
  t.bringDeck(emma, [...deck(99), { name: 'Boss', img: pic('boss'), commander: true }]);
  t.bringDeck(ben, deck(60));
  return { t, emma, ben };
}

test('the second player sits across, then the sides fill, and a fifth is turned away', () => {
  const t = new Table('ABCDE', 20);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((n) => t.sitDown(n).place), [0, 2, 1, 3]);
  assert.equal(t.sitDown('e'), 'This table is full.');
});

test('coming back to a seat takes its key', () => {
  const t = new Table('ABCDE', 20);
  const a = t.sitDown('a');
  assert.equal(t.sitDown('x', a.id, 'nope'), 'That seat is taken.');
  assert.equal(t.sitDown('x', a.id, a.key), a);
});

test('a deck arrives shuffled, with the commander in the command zone', () => {
  const { emma } = game();
  assert.equal(emma.piles.library.length, 99);
  assert.equal(emma.piles.command.length, 1);
});

test('hands, libraries and face-down cards stay private', () => {
  const { t, emma, ben } = game();
  t.act(emma, { type: 'draw', n: 7 });
  const benSees = t.viewFor(ben.id).seats[0];
  assert.equal(benSees.hand.length, 7);
  assert.ok(benSees.hand.every((c) => !c.name && !c.img));
  assert.equal(benSees.library, undefined);
  t.act(emma, { type: 'move', card: emma.piles.hand[0], to: emma.id, zone: 'battlefield', faceDown: true });
  assert.equal(t.viewFor(ben.id).seats[0].battlefield[0].name, undefined);
  assert.ok(t.viewFor(emma.id).seats[0].battlefield[0].name);
});

test('a card handed across the table lands by the edge facing the sender', () => {
  const { t, emma, ben } = game();
  t.act(emma, { type: 'draw' });
  const id = emma.piles.hand[0];
  t.act(emma, { type: 'move', card: id, to: ben.id, zone: 'battlefield' });
  const c = t.cards.get(id);
  assert.equal(c.holder, ben.id);
  assert.ok(c.y < 0.1);
  assert.equal(t.viewFor(ben.id).seats[1].battlefield[0].from, emma.id);
});

test('only an owner\'s commander goes in their command zone', () => {
  const { t, emma, ben } = game();
  t.act(emma, { type: 'draw' });
  const plain = emma.piles.hand[0];
  t.act(emma, { type: 'move', card: plain, to: emma.id, zone: 'command' });
  assert.equal(t.cards.get(plain).zone, 'hand');
  const boss = emma.piles.command[0];
  t.act(emma, { type: 'move', card: boss, to: ben.id, zone: 'command' });
  assert.equal(t.cards.get(boss).holder, emma.id);
});

test('commander damage comes off life; starting over clears it', () => {
  const { t, emma, ben } = game();
  const boss = emma.piles.command[0];
  t.act(emma, { type: 'commanderDamage', player: ben.id, commander: boss, by: 6 });
  assert.equal(ben.life, 34);
  assert.equal(ben.commanderDamage[boss], 6);
  t.act(ben, { type: 'startOver' });
  assert.equal(ben.life, 40);
  assert.deepEqual(ben.commanderDamage, {});
});

test('a token copy is gone once it leaves the battlefield', () => {
  const { t, emma } = game();
  t.act(emma, { type: 'draw' });
  const id = emma.piles.hand[0];
  t.act(emma, { type: 'move', card: id, to: emma.id, zone: 'battlefield', x: 0.5, y: 0.5 });
  t.act(emma, { type: 'copy', card: id });
  const token = emma.piles.battlefield[1];
  t.act(emma, { type: 'move', card: token, to: emma.id, zone: 'exile' });
  assert.equal(t.cards.has(token), false);
  assert.equal(emma.piles.exile.length, 0);
});

test('turning over transforms a double-faced card and flips anything else face down', () => {
  const t = new Table('ABCDE', 20);
  const a = t.sitDown('a');
  t.bringDeck(a, [{ name: 'Front // Back', img: pic(1), back: pic(2) }, { name: 'Plain', img: pic(3) }]);
  for (const id of [...a.piles.library]) t.act(a, { type: 'move', card: id, to: a.id, zone: 'battlefield' });
  const [dfc, plain] = a.piles.battlefield.map((id) => t.cards.get(id)).sort((x) => (x.back ? -1 : 1));
  t.act(a, { type: 'turnOver', card: dfc.id });
  t.act(a, { type: 'turnOver', card: plain.id });
  assert.equal(dfc.transformed, true);
  assert.equal(plain.faceDown, true);
});

test('leaving sends borrowed cards home', () => {
  const { t, emma, ben } = game();
  t.act(ben, { type: 'draw' });
  const id = ben.piles.hand[0];
  t.act(ben, { type: 'move', card: id, to: emma.id, zone: 'battlefield' });
  t.standUp(emma);
  assert.equal(t.cards.get(id).holder, ben.id);
  assert.equal(t.cards.get(id).zone, 'graveyard');
  assert.ok([...t.cards.values()].every((c) => c.owner === ben.id));
});

test('pictures from anywhere but Scryfall are dropped', () => {
  const t = new Table('ABCDE', 20);
  const a = t.sitDown('a');
  t.bringDeck(a, [{ name: 'x', img: 'https://example.com/x.jpg' }]);
  assert.equal([...t.cards.values()][0].img, '');
});
