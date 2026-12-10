import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';

const deck = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ name: `Card ${i}`, img: `https://cards.scryfall.io/normal/front/${i}.jpg`, ...extra }));

function table() {
  const room = new Room('ABCDE', 40);
  const a = room.join('Emma');
  const b = room.join('Ben');
  room.loadDeck(a, [...deck(99), { name: 'Boss', img: 'https://cards.scryfall.io/normal/front/x.jpg', commander: true }]);
  room.loadDeck(b, deck(60));
  return { room, a, b };
}

test('players sit across from each other first, then at the sides', () => {
  const room = new Room('ABCDE', 20);
  const seats = ['A', 'B', 'C', 'D'].map((n) => room.join(n).pos);
  assert.deepEqual(seats, [0, 2, 1, 3]);
  assert.equal(room.join('E'), 'This table already has four players.');
});

test('a returning player needs their key', () => {
  const room = new Room('ABCDE', 20);
  const a = room.join('A');
  assert.equal(room.join('x', a.id, 'wrong'), 'That seat belongs to someone else.');
  assert.equal(room.join('x', a.id, a.key), a);
});

test('loading a deck shuffles it and puts the commander in the command zone', () => {
  const { a } = table();
  assert.equal(a.zones.library.length, 99);
  assert.equal(a.zones.command.length, 1);
  assert.equal(a.life, 40);
});

test('hidden cards stay hidden', () => {
  const { room, a, b } = table();
  room.act(a, { type: 'draw', n: 7 });
  const seenByB = room.view(b.id).players.find((p) => p.id === a.id);
  assert.equal(seenByB.zones.hand.length, 7);
  assert.ok(seenByB.zones.hand.every((c) => !c.name && !c.img));
  assert.equal(seenByB.zones.library, undefined);
  const seenByA = room.view(a.id).players.find((p) => p.id === a.id);
  assert.ok(seenByA.zones.hand.every((c) => c.name));
  // Face down on the battlefield: only the player in front of it can peek.
  const id = a.zones.hand[0];
  room.act(a, { type: 'move', cardId: id, toPlayer: a.id, toZone: 'battlefield', faceDown: true });
  assert.ok(!room.view(b.id).players[0].zones.battlefield[0].name);
  assert.ok(room.view(a.id).players[0].zones.battlefield[0].name);
});

test('a card sent to another player lands near the edge facing the sender', () => {
  const { room, a, b } = table();
  room.act(a, { type: 'draw' });
  const id = a.zones.hand[0];
  room.act(a, { type: 'move', cardId: id, toPlayer: b.id, toZone: 'battlefield' });
  const c = room.cards.get(id);
  assert.equal(c.loc.player, b.id);
  assert.ok(c.y < 0.1, 'across from the sender, so near the top');
  assert.equal(room.view(b.id).players[1].zones.battlefield[0].from, a.id);
});

test('only commanders use the command zone, and only their owner\'s', () => {
  const { room, a, b } = table();
  room.act(a, { type: 'draw' });
  const plain = a.zones.hand[0];
  room.act(a, { type: 'move', cardId: plain, toPlayer: a.id, toZone: 'command' });
  assert.equal(room.cards.get(plain).loc.zone, 'hand');
  const boss = a.zones.command[0];
  room.act(a, { type: 'move', cardId: boss, toPlayer: b.id, toZone: 'command' });
  assert.equal(room.cards.get(boss).loc.player, a.id);
});

test('commander damage comes off life, and reset clears it', () => {
  const { room, a, b } = table();
  const boss = a.zones.command[0];
  room.act(a, { type: 'cmdDamage', playerId: b.id, commanderId: boss, delta: 5 });
  assert.equal(b.cmdDamage[boss], 5);
  assert.equal(b.life, 35);
  room.act(b, { type: 'reset' });
  assert.deepEqual(b.cmdDamage, {});
  assert.equal(b.life, 40);
});

test('tokens disappear when they leave the battlefield', () => {
  const { room, a } = table();
  room.act(a, { type: 'draw' });
  const id = a.zones.hand[0];
  room.act(a, { type: 'move', cardId: id, toPlayer: a.id, toZone: 'battlefield', x: 0.5, y: 0.5 });
  room.act(a, { type: 'copy', cardId: id });
  const token = a.zones.battlefield[1];
  assert.ok(room.cards.get(token).token);
  room.act(a, { type: 'move', cardId: token, toPlayer: a.id, toZone: 'graveyard' });
  assert.equal(room.cards.has(token), false);
  assert.equal(a.zones.graveyard.length, 0);
});

test('mulligan shuffles the hand away and draws seven', () => {
  const { room, a } = table();
  room.act(a, { type: 'draw', n: 3 });
  room.act(a, { type: 'mulligan' });
  assert.equal(a.zones.hand.length, 7);
  assert.equal(a.zones.library.length, 92);
});

test('leaving sends borrowed cards home and forgets the player', () => {
  const { room, a, b } = table();
  room.act(b, { type: 'draw' });
  const id = b.zones.hand[0];
  room.act(b, { type: 'move', cardId: id, toPlayer: a.id, toZone: 'battlefield' });
  room.leave(a);
  assert.equal(room.players.length, 1);
  assert.equal(room.cards.get(id).loc.player, b.id);
  assert.equal(room.cards.get(id).loc.zone, 'graveyard');
  assert.ok([...room.cards.values()].every((c) => c.owner === b.id));
});

test('only Scryfall pictures are kept', () => {
  const room = new Room('ABCDE', 20);
  const a = room.join('A');
  room.loadDeck(a, [{ name: 'X', img: 'https://evil.example/x.jpg' }, { name: 'Y', img: 'https://cards.scryfall.io/normal/front/y.jpg?123' }]);
  const imgs = [...room.cards.values()].map((c) => c.img).sort();
  assert.deepEqual(imgs, ['', 'https://cards.scryfall.io/normal/front/y.jpg?123']);
});
