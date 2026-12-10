// Bringing things to the table: a saved deck (with its custom art and card
// back) and the playmat picture.

import { app } from './state.js';
import { send } from './net.js';
import { unpackCards, getArt, savedPlaymat } from './store.js';
import { dataUrlToBlob } from './images.js';
import { toast } from './util.js';

const base = () => `/pic/${encodeURIComponent(app.code)}/${encodeURIComponent(app.playerId)}`;
const put = (path, body) => fetch(base() + path, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'X-Player-Key': app.key }, body });

export async function bringDeck(deck) {
  const cards = unpackCards(deck);
  const ids = [...new Set(cards.flatMap((c) => [c.art, c.artBack]).filter(Boolean))];
  let failed = 0;
  if (ids.length) {
    let done = 0;
    const queue = [...ids];
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift();
        try {
          const head = await fetch(`${base()}/art/${id}`, { method: 'HEAD' });
          if (!head.ok) {
            const blob = await getArt(id);
            if (!blob) throw new Error('missing');
            const res = await put(`/art/${id}`, blob);
            if (!res.ok) throw new Error(String(res.status));
          }
        } catch { failed++; }
        done++;
        toast(`Sending your card art… ${done} of ${ids.length}`, 4000);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }
  try {
    if (deck.cardBack) await put('/back', await dataUrlToBlob(deck.cardBack));
    else await fetch(base() + '/back', { method: 'DELETE', headers: { 'X-Player-Key': app.key } });
  } catch { /* the official back shows instead */ }
  send({ type: 'loadDeck', cards });
  toast(failed
    ? `${deck.name} is on the table. ${failed} custom picture${failed === 1 ? '' : 's'} couldn't be sent, so ${failed === 1 ? 'that card shows' : 'those cards show'} the usual art.`
    : `${deck.name} is shuffled and on the table.`, 3600);
}

export async function sendPlaymat(data = savedPlaymat()) {
  if (!app.code || !app.key) return false;
  try {
    const res = data
      ? await put('/mat', await dataUrlToBlob(data))
      : await fetch(base() + '/mat', { method: 'DELETE', headers: { 'X-Player-Key': app.key } });
    return res.ok;
  } catch { return false; }
}
