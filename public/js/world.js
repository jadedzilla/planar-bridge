// The table in one coordinate system. Its centre is (0, 0) and y points
// towards whoever sits at place 0. Each place has a mat, turned a quarter
// round the table per place, so place 1 is on place 0's left, 2 across and
// 3 on the right. Every tablet draws the same table, just turned so your
// own mat is the right way up in front of you.

export const MAT_W = 1600;
export const MAT_H = 1000;
export const CARD_W = 150;
export const CARD_H = 210;

// Inside a mat (its own coordinates, centre 0,0, y towards its player):
// the battlefield takes most of it, piles sit in a column on the right and
// the command zone in the top left.
const EDGE = 36;
export const PILES_X = MAT_W / 2 - EDGE - CARD_W / 2;
export const FIELD = {
  left: -MAT_W / 2 + EDGE,
  top: -MAT_H / 2 + EDGE,
  right: PILES_X - CARD_W / 2 - 40,
  bottom: MAT_H / 2 - EDGE,
};
export const PILE_SPOTS = {
  library: { x: PILES_X, y: -MAT_H / 2 + EDGE + CARD_H / 2 + 8 },
  graveyard: { x: PILES_X, y: 0 + 14 },
  exile: { x: PILES_X, y: MAT_H / 2 - EDGE - CARD_H / 2 - 8 },
};
// The command zone sits on the battlefield, top left.
export const COMMAND_SPOT = { x: FIELD.left + CARD_W / 2 + 6, y: FIELD.top + CARD_H / 2 + 6 };

export const rotate = (p, a) => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};

// ---------- The table ----------
// A long table, two players a side, facing each other. Places: 0 near left,
// 2 far left (across from 0), 1 far right (across from 3), 3 near right.
// The first two players to sit down face each other.
const MATS = [
  { x: -860, y: 640, a: 0 },
  { x: 860, y: -640, a: Math.PI },
  { x: -860, y: -640, a: Math.PI },
  { x: 860, y: 640, a: 0 },
];
const TABLE = { w: 4000, h: 3000 };
export const tableSize = () => TABLE;
export const placeAngle = (place) => MATS[place].a;
export const matCentre = (place) => ({ x: MATS[place].x, y: MATS[place].y });

// Mat coordinates <-> table coordinates.
export function fromMat(place, p) {
  const r = rotate(p, placeAngle(place));
  const c = matCentre(place);
  return { x: c.x + r.x, y: c.y + r.y };
}
export function toMat(place, p) {
  const c = matCentre(place);
  return rotate({ x: p.x - c.x, y: p.y - c.y }, -placeAngle(place));
}

// Battlefield spots are stored as 0..1 across the room a card has to move
// in, so a card never hangs off the mat whatever the screen.
const roomW = FIELD.right - FIELD.left - CARD_W;
const roomH = FIELD.bottom - FIELD.top - CARD_H;
export const spotToMat = (x, y) => ({ x: FIELD.left + CARD_W / 2 + x * roomW, y: FIELD.top + CARD_H / 2 + y * roomH });
export const matToSpot = (p) => ({
  x: Math.min(1, Math.max(0, (p.x - FIELD.left - CARD_W / 2) / roomW)),
  y: Math.min(1, Math.max(0, (p.y - FIELD.top - CARD_H / 2) / roomH)),
});

export const onMat = (p, pad = 0) => Math.abs(p.x) <= MAT_W / 2 + pad && Math.abs(p.y) <= MAT_H / 2 + pad;
export const onField = (p) => p.x >= FIELD.left - 20 && p.x <= FIELD.right + 20 && p.y >= FIELD.top - 20 && p.y <= FIELD.bottom + 20;
export function pileAt(p, hasCommand) {
  for (const [zone, s] of Object.entries(PILE_SPOTS)) {
    if (Math.abs(p.x - s.x) <= CARD_W / 2 + 18 && Math.abs(p.y - s.y) <= CARD_H / 2 + 18) return zone;
  }
  if (hasCommand && Math.abs(p.x - COMMAND_SPOT.x) <= CARD_W / 2 + 10 && Math.abs(p.y - COMMAND_SPOT.y) <= CARD_H / 2 + 10) return 'command';
  return null;
}

// Where a seat's hand is held: just beyond the near edge of their mat.
export const handSpot = (place, i, n) => {
  const spread = Math.min(70, 520 / Math.max(1, n));
  const off = (i - (n - 1) / 2) * spread;
  return { ...fromMat(place, { x: off, y: MAT_H / 2 + 150 + Math.abs(off) * 0.08 }), turn: off * 0.0016 };
};

// A thrown card: the first mat of `places` its path crosses, and where it
// crosses that mat's edge (in that mat's coordinates).
export function throwAt(from, dir, places) {
  const len = Math.hypot(dir.x, dir.y) || 1;
  const d = { x: dir.x / len, y: dir.y / len };
  let best = null;
  for (const place of places) {
    const o = toMat(place, from);
    const v = rotate(d, -placeAngle(place));
    // Slab test against the mat's rectangle.
    let t0 = 0;
    let t1 = Infinity;
    let ok = true;
    for (const [p, dv, half] of [[o.x, v.x, MAT_W / 2], [o.y, v.y, MAT_H / 2]]) {
      if (Math.abs(dv) < 1e-9) { if (Math.abs(p) > half) ok = false; continue; }
      let a = (-half - p) / dv;
      let b = (half - p) / dv;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
    }
    if (!ok || t0 > t1 || t1 <= 0) continue;
    if (!best || t0 < best.t) {
      // Land a card's length inside the edge it came over.
      const t = Math.min(t1, t0 + CARD_H * 0.9);
      best = { place, t, at: { x: o.x + v.x * t, y: o.y + v.y * t } };
    }
  }
  return best;
}
