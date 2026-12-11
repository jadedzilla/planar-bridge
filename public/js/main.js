// Starts the app: the way in, sitting down at a table, and the bits of
// the screen that stay put while the table moves underneath.

import { el, $, toast, plural } from './util.js';
import { connect, on, send } from './net.js';
import { session, serverSaid, forget, newLine, onChange, table, me, act, seatOf } from './model.js';
import { mySeat, setMySeat, myName, chosenDeck, myPlaymat } from './device.js';
import { bringDeck, sendPlaymat } from './pictures.js';
import { draw, applyCamera, clearScene, view } from './scene.js';
import { startTouch } from './touch.js';
import { showSeat, showTable, toggleTable, leanOver, refit, seatMoved } from './views.js';
import { refreshSheet, closeSheet, lifeSheet, menuSheet, sheetOpen } from './panels.js';
import { closeLift } from './inspect.js';
import { showHome, onHome, drawShelf } from './home.js';
import { startLens } from './lens.js';

let seated = false;
let firstView = true;
let lastLog = 0;
let lastRoll = '';

// ---------- Getting to a table ----------
onHome({
  open: (name, life) => { connect(); send({ type: 'open', name, life }); },
  join: (code, name) => { connect(); send({ type: 'join', code, name }); },
});

on('seated', async (msg) => {
  Object.assign(session, { code: msg.code, player: msg.player, key: msg.key });
  setMySeat({ code: msg.code, player: msg.player, key: msg.key });
  newLine();
  history.replaceState(null, '', `/s/${msg.code}`);
  const wasSeated = seated;
  seated = true;
  document.body.dataset.screen = 'game';
  if (!wasSeated) firstView = true;
  if (myPlaymat()) sendPlaymat();
});

on('table', async (msg) => {
  if (!seated) return;
  const fresh = !table();
  serverSaid(msg.table, msg.ack);
  if (fresh) {
    lastLog = msg.table.log.at(-1)?.at || 0;
    lastRoll = msg.table.roll?.id || '';
    const mine = me();
    const d = chosenDeck();
    const empty = mine && Object.values(mine.count).every((n) => !n);
    if (empty && d) {
      toast(`Shuffling up ${d.name}…`);
      const failed = await bringDeck(d, (m) => toast(m));
      if (failed) toast(`${plural(failed, 'custom picture')} couldn't be sent; those cards show their usual art.`);
    } else if (empty) {
      toast('Open the menu and pick Change deck to bring a deck.', 5000);
    }
  }
});

on('problem', (msg) => {
  if (msg.gone) {
    leaveTable(false);
    showHome({ note: msg.text });
    return;
  }
  if (!seated) { const p = $('#home .problem'); if (p) p.textContent = msg.text; else toast(msg.text); }
  else toast(msg.text);
});
on('left', () => leaveTable(false));
on('line', (up) => { document.body.classList.toggle('offline', !up); });

export function leaveTable(tell = true) {
  if (tell && seated) send({ type: 'leave' });
  seated = false;
  setMySeat(null);
  Object.assign(session, { code: '', player: '', key: '' });
  forget();
  closeSheet();
  closeLift();
  clearScene();
  history.replaceState(null, '', '/');
  showHome();
}

// ---------- Every change ----------
onChange((why) => {
  const t = table();
  if (!t || !seated) return;
  if (firstView) {
    firstView = false;
    draw();
    showSeat(0);
    // Then pull back to a gentle sweep of the table, and settle at your seat.
    setTimeout(() => showTable(0), 0);
    setTimeout(() => showSeat(1100), 420);
  } else draw();
  drawHud();
  refreshSheet();
  if (why === 'server') {
    seatMoved();
    news(t);
  }
});

function news(t) {
  if (t.roll && t.roll.id !== lastRoll) {
    lastRoll = t.roll.id;
    showRoll(t.roll);
  }
  const fresh = t.log.filter((l) => l.at > lastLog);
  if (fresh.length) {
    lastLog = fresh.at(-1).at;
    const theirs = fresh.filter((l) => !l.text.startsWith(`${me()?.name} `) && !/ rolled a d| flipped a coin/.test(l.text));
    if (theirs.length) toast(theirs.at(-1).text, 3200);
  }
}

// ---------- The bits that stay put ----------
function buildHud() {
  const lifeDial = el('div#life', { role: 'group', 'aria-label': 'Your life' },
    el('button.up', { type: 'button', 'aria-label': 'Gain 1 life' }, '+'),
    el('output.value'),
    el('button.down', { type: 'button', 'aria-label': 'Lose 1 life' }, '−'),
    el('small.cmd'));
  dialGestures(lifeDial);
  $('#hud').replaceChildren(
    el('button#menu-btn.round', { type: 'button', 'aria-label': 'Table menu', onclick: menuSheet }, el('i'), el('i'), el('i')),
    lifeDial,
    el('button#view-btn.round', { type: 'button', onclick: () => (view.mode === 'seat' ? showTable() : showSeat()) }, el('span')),
    el('div#lean', { hidden: true },
      el('i.dot'), el('b.lean-name'),
      el('button.mini', { type: 'button', onclick: () => leanLife(-1) }, '−'),
      el('output.lean-life'),
      el('button.mini', { type: 'button', onclick: () => leanLife(1) }, '+'),
      el('button.pill', { type: 'button', onclick: () => showSeat() }, 'Back to my seat')),
    el('div#roll'),
    el('div#offline', {}, 'Reconnecting…'));
  $('#plates').addEventListener('click', (e) => {
    const p = e.target.closest('.plate');
    if (p) leanOver(p.dataset.seat);
  });
  $('#plates').addEventListener('contextmenu', (e) => {
    const p = e.target.closest('.plate');
    if (p) { e.preventDefault(); lifeSheet(p.dataset.seat); }
  });
}
function leanLife(by) {
  const id = $('#lean').dataset.seat;
  if (id) act({ type: 'life', player: id, by });
}

function drawHud() {
  const mine = me();
  if (!mine) return;
  const dial = $('#life');
  dial.style.setProperty('--seat', mine.color);
  dial.querySelector('.value').textContent = mine.life;
  const worst = Math.max(0, ...Object.values(mine.commanderDamage));
  dial.querySelector('.cmd').textContent = worst ? `${worst} cmdr` : '';
  dial.classList.toggle('low', mine.life <= 5);
  const lean = $('#lean');
  if (!lean.hidden) {
    const s = seatOf(lean.dataset.seat);
    if (s) lean.querySelector('.lean-life').textContent = s.life;
    else showSeat();
  }
}

// The life dial: tap the top to gain, the bottom to lose, or roll it with
// a finger. Hold it for everyone's life and commander damage.
function dialGestures(dial) {
  let start = null;
  let timer = 0;
  dial.addEventListener('pointerdown', (e) => {
    start = { y: e.clientY, steps: 0, half: e.target.closest('.down') ? -1 : e.target.closest('.up') ? 1 : 0, moved: false };
    dial.setPointerCapture(e.pointerId);
    timer = setTimeout(() => { start = null; lifeSheet(table().you); }, 520);
  });
  dial.addEventListener('pointermove', (e) => {
    if (!start) return;
    const steps = Math.trunc((start.y - e.clientY) / 22);
    if (Math.abs(start.y - e.clientY) > 8) { start.moved = true; clearTimeout(timer); }
    if (steps !== start.steps) {
      act({ type: 'life', player: table().you, by: steps - start.steps });
      start.steps = steps;
      dial.classList.remove('spin'); void dial.offsetWidth; dial.classList.add('spin');
    }
  });
  dial.addEventListener('pointerup', () => {
    clearTimeout(timer);
    if (start && !start.moved && start.half) act({ type: 'life', player: table().you, by: start.half });
    start = null;
  });
  dial.addEventListener('pointercancel', () => { clearTimeout(timer); start = null; });
}

function showRoll(r) {
  const box = $('#roll');
  const who = seatOf(r.by);
  box.replaceChildren(el(`div.die.d${r.sides}`, { style: { '--seat': who?.color || '#888' } }, el('b', {}, r.result)), el('small', {}, r.text));
  box.classList.remove('show'); void box.offsetWidth; box.classList.add('show');
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.remove('show'), 3200);
}

// ---------- Keys, for a keyboard ----------
addEventListener('keydown', (e) => {
  if (!seated || e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { closeLift(); closeSheet(); if (view.mode !== 'seat') showSeat(); return; }
  if (sheetOpen()) return;
  const k = e.key.toLowerCase();
  if (k === 'd') act({ type: 'draw', n: 1 });
  else if (k === 'u') act({ type: 'untapAll' });
  else if (k === ' ' || k === 't') { e.preventDefault(); toggleTable(); }
});

addEventListener('resize', () => { if (seated) { refit(); draw(); } });

// ---------- Start ----------
buildHud();
startTouch();
startLens();
applyCamera();
addEventListener('storage', (e) => { if (e.key === 'ps:decks' && !seated) drawShelf(); });

const linkCode = (location.pathname.match(/^\/s\/([A-Za-z0-9]{5})$/) || [])[1]?.toUpperCase() || '';
const saved = mySeat();
if (saved?.code && (!linkCode || linkCode === saved.code)) {
  // Sit back down where you were.
  Object.assign(session, saved);
  showHome({ code: saved.code });
  seated = true;
  document.body.dataset.screen = 'game';
} else {
  showHome({ code: linkCode });
}
connect(() => {
  // Sit (back) down whenever the line opens while you have a seat.
  if (seated && session.code) send({ type: 'join', code: session.code, name: myName() || 'Player', player: session.player, key: session.key });
});
