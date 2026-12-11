// Pictures players bring: shrunk to small JPEGs on the device, then sent to
// the table so every tablet shows them.

import { session } from './model.js';
import { send } from './net.js';
import { cardsOf, readArt, myPlaymat } from './device.js';

function open(file) {
  const url = URL.createObjectURL(file);
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error("That file isn't a picture this browser can open."));
    img.src = url;
  }).finally(() => setTimeout(() => URL.revokeObjectURL(url), 1000));
}
const jpeg = (canvas, q) => new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', q));
async function smallEnough(canvas, max, qualities = [0.86, 0.76, 0.66, 0.56, 0.46]) {
  for (const q of qualities) {
    const b = await jpeg(canvas, q);
    if (b && b.size <= max) return b;
  }
  return null;
}

export async function playmatPicture(file) {
  const img = await open(file);
  for (let side = 1800; side > 400; side = Math.round(side * 0.8)) {
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k) || 1;
    c.height = Math.round(img.naturalHeight * k) || 1;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await smallEnough(c, 380 * 1024, [0.84, 0.72]);
    if (b) return b;
  }
  throw new Error('That picture is too big to use.');
}

// Cropped to a card's shape (63:88) at Scryfall's size.
export async function cardPicture(file, max = 150 * 1024) {
  const img = await open(file);
  const W = 488, H = 680;
  const k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.drawImage(img, (img.naturalWidth - W / k) / 2, (img.naturalHeight - H / k) / 2, W / k, H / k, 0, 0, W, H);
  const b = await smallEnough(c, max);
  if (!b) throw new Error('That picture is too big to use.');
  return b;
}

export const asDataUrl = (blob) => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});
const asBlob = async (dataUrl) => (await fetch(dataUrl)).blob();

export function choosePictures(many = false) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: many });
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

// ---- Sending to the table ----
const base = () => `/pic/${session.code}/${session.player}`;
const upload = (path, body) => fetch(base() + path, { method: body ? 'PUT' : 'DELETE', headers: { 'Content-Type': 'image/jpeg', 'X-Seat-Key': session.key }, body: body || undefined });

export async function sendPlaymat(dataUrl = myPlaymat()) {
  try { return (await upload('/mat', dataUrl ? await asBlob(dataUrl) : null)).ok; } catch { return false; }
}

// Brings a saved deck: its custom art first, then its card back, then the cards.
export async function bringDeck(d, progress = () => {}) {
  const cards = cardsOf(d);
  const ids = [...new Set(cards.flatMap((c) => [c.art, c.artBack]).filter(Boolean))];
  let failed = 0;
  let done = 0;
  const queue = [...ids];
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift();
      try {
        if (!(await fetch(`${base()}/art/${id}`, { method: 'HEAD' })).ok) {
          const blob = await readArt(id);
          if (!blob || !(await upload(`/art/${id}`, blob)).ok) throw new Error();
        }
      } catch { failed++; }
      progress(`Sending your card art… ${++done} of ${ids.length}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  try { await upload('/back', d.cardBack ? await asBlob(d.cardBack) : null); } catch { /* the official back shows */ }
  send({ type: 'deck', cards });
  return failed;
}
