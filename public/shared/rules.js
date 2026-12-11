// Table rules shared by the server and the tablets, so a tablet can show the
// result of a move straight away and the server agrees with it.

export const MAX_SEATS = 4;
export const ZONES = ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command'];
export const SEAT_COLORS = ['#e0a526', '#3b8fd9', '#d9534f', '#3fae6a'];
export const STARTING_LIFE = [20, 30, 40];
export const LETHAL_COMMANDER_DAMAGE = 21;

export const clamp = (v, lo, hi) => {
  v = Number(v);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
};

// Seats go clockwise round the table. From a seat, 1 is on the left,
// 2 across and 3 on the right.
export const relativeSeat = (from, to) => (to - from + 4) % 4;

// Only a commander goes into a command zone, and only its owner's.
export function mayEnter(card, zone, toPlayerId) {
  if (zone === 'command' || card.zone === 'command') {
    if (!card.commander) return false;
    if (zone === 'command' && toPlayerId !== card.owner) return false;
  }
  return ZONES.includes(zone);
}

// A card handed across the table lands just inside the edge that faces
// whoever sent it. `rel` is the sender's seat as seen from the receiver.
export function landingSpot(rel, jitter = 0) {
  const j = jitter * 0.2;
  switch (rel) {
    case 1: return { x: 0.03, y: 0.45 + j };
    case 2: return { x: 0.45 + j, y: 0.03 };
    case 3: return { x: 0.97, y: 0.45 + j };
    default: return { x: 0.45 + j, y: 0.6 };
  }
}

// What happens to a card's state when it changes zone.
export function settleInZone(card, zone, fromZone, spot) {
  if (zone === 'battlefield') {
    if (fromZone !== 'battlefield') {
      card.tapped = false;
      card.counters = 0;
    }
    if (spot) {
      card.x = clamp(spot.x, 0, 1);
      card.y = clamp(spot.y, 0, 1);
    }
  } else {
    card.tapped = false;
    card.counters = 0;
    card.faceDown = false;
    if (zone !== 'exile') card.transformed = false;
  }
}
