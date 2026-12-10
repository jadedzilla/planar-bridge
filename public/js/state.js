// The table as this device knows it, plus small lookups used everywhere.

export const app = {
  s: null, // the table, as the server last sent it to us
  code: '',
  playerId: '',
  key: '',
  focus: null, // id of the player whose playmat is open over ours
  tableView: false,
  handOpen: true,
};

export const me = () => app.s?.players.find((p) => p.id === app.s.you) || null;
export const playerById = (id) => app.s?.players.find((p) => p.id === id) || null;
export const others = () => app.s?.players.filter((p) => p.id !== app.s.you) || [];

// Seats go clockwise. From my seat: 1 = on my left, 2 = across, 3 = on my right.
export const relOf = (p, from = me()) => (p.pos - from.pos + 4) % 4;
export const playerAtRel = (rel) => others().find((p) => relOf(p) === rel) || null;
export const REL_NAME = { 1: 'left', 2: 'across', 3: 'right' };

export const PILES = ['graveyard', 'exile', 'command'];
export const ZONE_NAME = { library: 'Library', hand: 'Hand', battlefield: 'Battlefield', graveyard: 'Graveyard', exile: 'Exile', command: 'Command zone' };

export function findCard(id) {
  for (const p of app.s?.players || []) {
    for (const [zone, list] of Object.entries(p.zones)) {
      const card = list.find((c) => c.id === id);
      if (card) return { card, player: p, zone };
    }
  }
  return null;
}

// Pictures players uploaded live on the server with the table.
export const picUrl = (playerId, kind, version) => {
  const base = `/pic/${encodeURIComponent(app.code)}/${encodeURIComponent(playerId)}/${kind}`;
  return kind === 'art' ? `${base}/${encodeURIComponent(version)}` : `${base}?v=${version}`;
};

// Applies a move to our copy of the table straight away, so the card settles
// where it was dropped without waiting for the server. The server's next
// update replaces this copy either way.
export function moveLocally(cardId, toId, zone, opts = {}) {
  const hit = findCard(cardId);
  const to = playerById(toId);
  if (!hit || !to || !to.zones[zone]) return false;
  const { card, player: from } = hit;
  hit.player.zones[hit.zone].splice(hit.player.zones[hit.zone].indexOf(card), 1);
  from.counts[hit.zone]--;
  to.counts[zone]++;
  const moved = { ...card };
  if (zone === 'battlefield') {
    if (opts.x !== undefined) { moved.x = opts.x; moved.y = opts.y; }
    if (hit.zone !== 'battlefield') { moved.tapped = false; moved.counters = 0; }
  } else {
    moved.tapped = false;
    moved.counters = 0;
    moved.faceDown = false;
  }
  const list = to.zones[zone];
  if (zone === 'battlefield') list.push(moved);
  else if (typeof opts.index === 'number') list.splice(Math.max(0, Math.min(list.length, opts.index)), 0, moved);
  else list.push(moved);
  return true;
}
