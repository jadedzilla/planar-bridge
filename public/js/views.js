// Moving between views: opening another player's mat out of their edge, and
// pulling back to see the whole table.

import { app, me } from './state.js';
import { render, layoutTableView } from './game.js';
import { closeSheet } from './sheet.js';
import { $, $$, reduceMotion, easeInOut } from './util.js';

let busy = false;

// One clock drives every property of the opening, so the clip and the
// movement can never drift apart.
function tween(ms, step) {
  return new Promise((done) => {
    const t0 = performance.now();
    const frame = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      step(easeInOut(t));
      if (t < 1) requestAnimationFrame(frame);
      else done();
    };
    requestAnimationFrame(frame);
  });
}

// The board grows out of the player's edge band like a drawer pulled out,
// and folds back into it when closed.
async function playFocus(playerId, opening) {
  const area = $('#focusArea');
  const band = $(`.edge[data-player="${playerId}"]`);
  if (!band || reduceMotion.matches) return;
  const a = area.getBoundingClientRect();
  const b = band.getBoundingClientRect();
  const stage = $('.focus-stage', area);
  const bar = $('.focus-bar', area);
  const ins = { t: b.top - a.top, r: a.right - b.right, b: a.bottom - b.bottom, l: b.left - a.left };
  const shift = { x: (b.left + b.width / 2 - (a.left + a.width / 2)) * 0.35, y: (b.top + b.height / 2 - (a.top + a.height / 2)) * 0.35 };
  const set = (p) => {
    const q = 1 - p;
    area.style.clipPath = `inset(${ins.t * q}px ${ins.r * q}px ${ins.b * q}px ${ins.l * q}px round ${14 + 4 * p}px)`;
    stage.style.transform = `translate(${shift.x * q}px, ${shift.y * q}px)`;
    bar.style.opacity = Math.max(0, p * 1.6 - 0.6);
    area.style.setProperty('--shade', p);
  };
  set(opening ? 0 : 1);
  await tween(opening ? 560 : 460, (t) => set(opening ? t : 1 - t));
  area.style.clipPath = '';
  stage.style.transform = '';
  bar.style.opacity = '';
}

export async function setFocus(id) {
  if (busy || app.tableView) return;
  busy = true;
  try {
    const prev = app.focus;
    const next = prev === id ? null : id;
    if (prev) {
      await playFocus(prev, false);
      app.focus = null;
      render({ quiet: true });
    }
    if (next) {
      app.focus = next;
      closeSheet();
      render({ quiet: true });
      await playFocus(next, true);
    }
  } finally { busy = false; }
}

// The transform that makes rectangle `at` (inside el) cover rectangle `to`.
function zoomOnto(el, at, to) {
  const g = el.getBoundingClientRect();
  const s = to.width / at.width;
  return `translate(${to.left - g.left - s * (at.left - g.left)}px, ${to.top - g.top - s * (at.top - g.top)}px) scale(${s})`;
}

// The table view pulls the camera back from your mat until every mat is in
// view; leaving pushes back in to exactly the picture you started from.
export async function setTableView(on) {
  if (busy || on === app.tableView || !app.s) return;
  busy = true;
  const game = $('#game');
  const grid = $('.tv-grid');
  const still = reduceMotion.matches;
  const fade = (from, to, ms) => !still && $$('.tv-label, .tv-back').forEach((el) => el.animate([{ opacity: from }, { opacity: to }], { duration: ms, easing: 'ease', fill: 'both' }));
  const myFrame = () => $('.tv-cell.mine .tv-stage');
  try {
    if (on) {
      app.focus = null;
      closeSheet();
      const full = $('#myArea').getBoundingClientRect();
      app.tableView = true;
      game.classList.add('table-mode');
      $('#tableView').hidden = false;
      render({ quiet: true });
      if (!still) {
        const anim = grid.animate([{ transform: zoomOnto(grid, myFrame().getBoundingClientRect(), full) }, { transform: 'none' }], { duration: 720, easing: 'cubic-bezier(.45,0,.15,1)' });
        fade(0, 1, 720);
        await anim.finished;
      }
    } else {
      if (!still) {
        game.classList.add('table-leaving');
        const anim = grid.animate([{ transform: 'none' }, { transform: zoomOnto(grid, myFrame().getBoundingClientRect(), $('#myArea').getBoundingClientRect()) }], { duration: 620, easing: 'cubic-bezier(.45,0,.15,1)', fill: 'forwards' });
        fade(1, 0, 420);
        await anim.finished;
      }
      app.tableView = false;
      game.classList.remove('table-mode', 'table-leaving');
      $('#tableView').hidden = true;
      render({ quiet: true });
      grid.getAnimations().forEach((x) => x.cancel());
      $$('.tv-label, .tv-back').forEach((el) => el.getAnimations().forEach((x) => x.cancel()));
    }
  } finally { busy = false; }
}

addEventListener('resize', () => {
  if (app.tableView) layoutTableView();
});

export const viewBusy = () => busy;
export { me };
