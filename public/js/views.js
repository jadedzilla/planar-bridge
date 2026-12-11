// Where you're looking: your own seat, the whole table, leaning over to
// look at someone else's side, or anywhere you've moved to by hand.

import { $ } from './util.js';
import { me, seatOf, table } from './model.js';
import { glideTo, seatView, tableView } from './camera.js';
import { view, placePlates } from './scene.js';

const myPlace = () => me()?.place ?? 0;

function settle() {
  document.body.dataset.view = view.mode;
  const banner = $('#lean');
  if (banner) {
    const s = view.mode === 'lean' ? table()?.seats.find((x) => x.place === view.place) : null;
    banner.hidden = !s;
    if (s) {
      banner.style.setProperty('--seat', s.color);
      banner.querySelector('.lean-name').textContent = `${s.name}'s side`;
      banner.dataset.seat = s.id;
      banner.querySelector('.lean-life').textContent = s.life;
    }
  }
  placePlates();
}

export function showSeat(ms) {
  Object.assign(view, { mode: 'seat', place: myPlace() });
  glideTo(seatView(myPlace()), ms);
  settle();
}
export function showTable(ms) {
  Object.assign(view, { mode: 'table' });
  glideTo(tableView(myPlace()), ms);
  settle();
}
export const toggleTable = () => (view.mode === 'seat' ? showTable() : showSeat());

// Look at another player's mat the right way up for them.
export function leanOver(seatId) {
  const s = seatOf(seatId);
  if (!s) return;
  if (view.mode === 'lean' && view.place === s.place) { showSeat(); return; }
  Object.assign(view, { mode: 'lean', place: s.place });
  glideTo(seatView(s.place), 700);
  settle();
}

export function freeLook() {
  if (view.mode === 'free') return;
  view.mode = 'free';
  settle();
}

// Keep the view framed when the screen changes size or seats change.
export function refit() {
  if (view.mode === 'seat') showSeat(0);
  else if (view.mode === 'table') showTable(0);
  else if (view.mode === 'lean') glideTo(seatView(view.place), 0);
  else settle();
}
export function seatMoved() {
  if (view.mode === 'seat' && view.place !== myPlace()) showSeat(700);
  else settle();
}
