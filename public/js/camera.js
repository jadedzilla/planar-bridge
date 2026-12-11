// The camera looking down at the table. It glides between views: your own
// seat, the whole table, or leaning over to look at someone else's mat.

import { MAT_W, MAT_H, tableSize, matCentre, placeAngle, rotate } from './world.js';

// x, y: table point at the middle of the screen; zoom: pixels per unit;
// turn: how far the table is turned (radians).
export const cam = { x: 0, y: 0, zoom: 0.3, turn: 0 };
let goal = null;
let from = null;
let started = 0;
let length = 1;
const listeners = [];
export const onMove = (fn) => listeners.push(fn);
const moved = () => listeners.forEach((fn) => fn());

export const screen = () => ({ w: innerWidth, h: innerHeight });
// Room kept clear at the bottom of the screen for your hand.
export const handRoom = () => Math.min(130, innerHeight * 0.16);

export function toScreen(p, c = cam) {
  const r = rotate({ x: p.x - c.x, y: p.y - c.y }, c.turn);
  return { x: innerWidth / 2 + r.x * c.zoom, y: innerHeight / 2 + r.y * c.zoom };
}
export function toTable(p, c = cam) {
  const r = rotate({ x: (p.x - innerWidth / 2) / c.zoom, y: (p.y - innerHeight / 2) / c.zoom }, -c.turn);
  return { x: c.x + r.x, y: c.y + r.y };
}
// A screen direction as a table direction.
export const dirToTable = (v) => rotate(v, -cam.turn);

// Views.
export function seatView(place) {
  const { w, h } = screen();
  const room = handRoom();
  const usable = h - room;
  const zoom = Math.min((w - 24) / MAT_W, (usable - 24) / MAT_H);
  const c = matCentre(place);
  // Sit the mat just above the hand; any spare room shows the table beyond.
  const matMid = h - room - 12 - (MAT_H * zoom) / 2;
  const turn = -placeAngle(place);
  const shift = rotate({ x: 0, y: (h / 2 - matMid) / zoom }, -turn);
  return { x: c.x + shift.x, y: c.y + shift.y, zoom, turn };
}
export function tableView(myPlace) {
  const { w, h } = screen();
  const room = handRoom();
  const t = tableSize();
  const zoom = Math.min((w - 20) / t.w, (h - room - 20) / t.h);
  // Nudge the table up out of the way of your hand.
  const shift = rotate({ x: 0, y: room / 2 / zoom }, placeAngle(myPlace));
  return { x: shift.x, y: shift.y, zoom, turn: -placeAngle(myPlace) };
}
export const zoomLimits = () => ({ min: tableView(0).zoom * 0.8, max: seatView(0).zoom * 2.6 });

export function glideTo(view, ms = 520) {
  // Turn the short way round.
  let t = view.turn;
  while (t - cam.turn > Math.PI) t -= Math.PI * 2;
  while (t - cam.turn < -Math.PI) t += Math.PI * 2;
  from = { ...cam };
  goal = { ...view, turn: t };
  started = performance.now();
  length = ms;
  if (ms <= 0) { Object.assign(cam, goal); goal = null; moved(); return; }
  requestAnimationFrame(step);
}
export const gliding = () => !!goal;

const ease = (t) => 1 - Math.pow(1 - t, 3);
function step(now) {
  if (!goal) return;
  const t = Math.min(1, (now - started) / length);
  const e = ease(t);
  // Zoom eases on a log scale so zooming out and in feel the same.
  for (const k of ['x', 'y', 'turn']) cam[k] = from[k] + (goal[k] - from[k]) * e;
  cam.zoom = Math.exp(Math.log(from.zoom) + (Math.log(goal.zoom) - Math.log(from.zoom)) * e);
  moved();
  if (t < 1) requestAnimationFrame(step); else goal = null;
}

// Hand gestures move the camera directly.
export function nudge(dx, dy) {
  goal = null;
  const r = rotate({ x: dx / cam.zoom, y: dy / cam.zoom }, -cam.turn);
  cam.x -= r.x;
  cam.y -= r.y;
  keepOnTable();
  moved();
}
export function zoomAt(p, factor) {
  goal = null;
  const before = toTable(p);
  const { min, max } = zoomLimits();
  cam.zoom = Math.min(max, Math.max(min, cam.zoom * factor));
  const after = toTable(p);
  cam.x += before.x - after.x;
  cam.y += before.y - after.y;
  keepOnTable();
  moved();
}
function keepOnTable() {
  const d = Math.hypot(cam.x, cam.y);
  const r = Math.max(tableSize().w, tableSize().h) / 2;
  if (d > r) { cam.x *= r / d; cam.y *= r / d; }
}
