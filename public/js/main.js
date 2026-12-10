// Starts the app: the home screen, the connection, and the table.

import { app, me, playerById } from './state.js';
import { connect, send, on } from './net.js';
import { render, resetGameView, act, layoutHand } from './game.js';
import { initDrag } from './drag.js';
import { initSheet, closeSheet } from './sheet.js';
import { initHome, error, busy, renderShelf } from './home.js';
import { setTableView, setFocus } from './views.js';
import { openMainMenu, openLifeSheet, invite, toggleLog, openDeckChooser, openLibraryMenu } from './menus.js';
import { pickedDeck, savedPlaymat, savedSession, saveSession } from './store.js';
import { bringDeck, sendPlaymat } from './upload.js';
import { $, toast, onPress } from './util.js';

let firstState = true;
let lastFlash = null;

function showLanding(message) {
  app.s = null;
  $('#game').hidden = true;
  $('#landing').hidden = false;
  busy(false);
  error(message);
  renderShelf();
  closeSheet();
  if (location.pathname !== '/' && !location.pathname.startsWith('/s/')) history.replaceState(null, '', '/');
}

function showGame() {
  $('#landing').hidden = true;
  $('#game').hidden = false;
}

// ---------- Messages from the server ----------
on('joined', (msg) => {
  if (app.code !== msg.code || app.playerId !== msg.playerId) {
    resetGameView();
    firstState = true;
  }
  Object.assign(app, { code: msg.code, playerId: msg.playerId, key: msg.key });
  saveSession({ code: msg.code, playerId: msg.playerId, key: msg.key });
  history.replaceState(null, '', `/s/${msg.code}`);
  showGame();
});

on('state', ({ state }) => {
  app.s = state;
  if (!me()) return;
  render();
  if (firstState) {
    firstState = false;
    lastFlash = state.flash?.id || null;
    onSeated();
  }
  if (state.flash && state.flash.id !== lastFlash) {
    lastFlash = state.flash.id;
    showFlash(state.flash);
  }
});

on('error', (msg) => {
  busy(false);
  if (msg.gone) {
    saveSession(null);
    return showLanding(msg.error);
  }
  if (app.s) toast(msg.error); else error(msg.error);
});

on('left', () => {
  saveSession(null);
  app.code = app.playerId = app.key = '';
  resetGameView();
  history.replaceState(null, '', '/');
  showLanding('');
});

on('status', (s) => {
  $('#connection').hidden = s === 'open' || !app.s;
});

// After sitting down: bring the picked deck and the playmat picture.
async function onSeated() {
  const mine = me();
  const empty = Object.values(mine.counts).every((n) => n === 0);
  if (mine.mat === 0 && savedPlaymat()) sendPlaymat();
  if (empty) {
    const deck = pickedDeck();
    if (deck) bringDeck(deck);
    else setTimeout(() => toast('Open the menu and choose Bring a deck to play.', 4000), 600);
  }
}

// Dice rolls and coin flips show for everyone.
function showFlash(f) {
  const el = $('#flash');
  el.style.setProperty('--accent', playerById(f.by)?.color || '');
  el.innerHTML = `<div class="die d${f.sides}"><b>${f.result}</b></div><p>${f.text.replace(/</g, '&lt;')}</p>`;
  el.hidden = false;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(showFlash.t);
  showFlash.t = setTimeout(() => { el.hidden = true; }, 3200);
}

// ---------- The game screen's own controls ----------
function bindGame() {
  $('#inviteBtn').onclick = invite;
  $('#tableBtn').onclick = () => setTableView(!app.tableView);
  $('#drawBtn').onclick = () => (me()?.counts.library ? act({ type: 'draw', n: 1 }) : toast(me()?.counts.hand || me()?.counts.battlefield ? 'Your library is empty.' : 'Bring a deck first.'));
  $('#menuBtn').onclick = openMainMenu;
  $('#tvBack').onclick = () => setTableView(false);
  $('#handTab').onclick = () => {
    app.handOpen = !app.handOpen;
    $('#handBar').classList.toggle('closed', !app.handOpen);
  };
  $('#logClose').onclick = () => toggleLog(false);
  // Life: tap the buttons, or the puck for commander damage and more.
  for (const b of document.querySelectorAll('#lifeDock [data-life]')) {
    const d = Number(b.dataset.life);
    let rep = 0;
    const step = () => act({ type: 'life', playerId: app.s.you, delta: d }, () => { me().life += d; });
    onPress(b, { tap: step, long: () => { step(); rep = setInterval(step, 140); }, ms: 420 });
    const stop = () => clearInterval(rep);
    b.addEventListener('pointerup', stop);
    b.addEventListener('pointerleave', stop);
    b.addEventListener('pointercancel', stop);
  }
  $('#lifePuck').onclick = () => openLifeSheet(app.s.you);
  // Other players' life, from their opened mat or the table view.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-plife]');
    const holder = e.target.closest('[data-player]');
    if (b && holder) act({ type: 'life', playerId: holder.dataset.player, delta: Number(b.dataset.plife) });
    const open = e.target.closest('[data-lifesheet]');
    if (open && holder) openLifeSheet(holder.dataset.player);
  });
  $('#focusClose').onclick = () => setFocus(app.focus);
  addEventListener('resize', () => { if (app.s) layoutHand(); });

  // Keyboard, on desktop.
  addEventListener('keydown', (e) => {
    if (!app.s || e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey) return;
    if (e.key === 'd') act({ type: 'draw', n: 1 });
    else if (e.key === 't') setTableView(!app.tableView);
    else if (e.key === 'u') act({ type: 'untapAll' });
    else if (e.key === 'l') openLibraryMenu();
    else if (e.key === 'h') $('#handTab').click();
  });

  // Foil sheen follows the tablet's tilt.
  addEventListener('deviceorientation', (e) => {
    if (e.beta == null) return;
    const root = document.documentElement.style;
    root.setProperty('--tilt-x', Math.max(-1, Math.min(1, (e.gamma || 0) / 30)).toFixed(3));
    root.setProperty('--tilt-y', Math.max(-1, Math.min(1, ((e.beta || 0) - 40) / 30)).toFixed(3));
  });
  // On desktop, the mouse over a foil card does the same for that card.
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const card = e.target.closest?.('.card[data-finish]');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--tilt-x', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
    card.style.setProperty('--tilt-y', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
  });
}

// ---------- Start ----------
function boot() {
  initSheet();
  initDrag();
  bindGame();
  initHome({
    create(name, life) {
      busy(true);
      error('');
      connect();
      send({ type: 'create', name, startingLife: life });
    },
    join(name, code) {
      busy(true);
      error('');
      const s = savedSession();
      connect();
      send(s && s.code === code ? { type: 'join', code, name, playerId: s.playerId, key: s.key } : { type: 'join', code, name });
    },
  });
  // Every time the line comes back, sit back down in the same seat.
  connect(() => {
    const s = savedSession();
    if (s && app.code === s.code) send({ type: 'join', code: s.code, playerId: s.playerId, key: s.key });
  });
  const session = savedSession();
  const urlCode = (location.pathname.match(/^\/s\/([A-Za-z0-9]{5})/) || [])[1]?.toUpperCase();
  if (session && (!urlCode || urlCode === session.code)) {
    app.code = session.code;
    $('#landing').hidden = true;
    $('#connection').hidden = false; // the join goes out as soon as the line opens
  } else {
    showLanding('');
  }
}

boot();
export { openDeckChooser };
