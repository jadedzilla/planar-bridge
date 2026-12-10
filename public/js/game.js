// The game screen: puts every playmat where it belongs, keeps the edges,
// hand and life counter up to date, and animates cards between renders.

import { app, me, playerById, others, relOf, playerAtRel, findCard, moveLocally, picUrl } from './state.js';
import { cardEls, cardElement, paintCard, snapshot, glideFrom, flyGhost, preloadTable } from './cards.js';
import { matFor, renderMat, forgetMats, libraryRect } from './mat.js';
import { refreshSheet } from './sheet.js';
import { send } from './net.js';
import { $, $$, esc, reduceMotion } from './util.js';

const TV_SEATS = [1, 2, 0, 3]; // table view grid: top-left, top-right, bottom-left, bottom-right
export { TV_SEATS };

// Things the drag code hands over for the next render.
export const handoff = {
  dropRects: new Map(), // card id -> where it was let go, to glide from
  thrown: new Set(), // card ids already shown flying off, so no second animation
  libraryDrop: null, // { rect, ghost } for a card dragged off the top of a library
  carrying: null, // id of the card in someone's hand right now
};

let prevCounts = new Map();
const arrived = new Set();
let lastLife = null;

// Sends an action, and optionally changes our copy of the table right away.
export function act(msg, local) {
  send(msg);
  if (local && app.s) {
    local();
    render();
  }
}

export function moveCard(cardId, toPlayer, toZone, opts = {}) {
  const msg = { type: 'move', cardId, toPlayer, toZone, ...opts };
  if (cardId === 'LIBRARY_TOP') return act(msg);
  act(msg, () => moveLocally(cardId, toPlayer, toZone, opts));
}

// ---------- Rendering ----------
export function render({ quiet = false } = {}) {
  const s = app.s;
  const mine = me();
  if (!s || !mine) return;
  if (app.focus && !playerById(app.focus)) app.focus = null;
  const before = quiet ? null : snapshot();
  for (const [id, r] of handoff.dropRects) before?.set(id, r);
  const used = new Set();

  renderEdges();

  // My mat: full screen, or in my seat in the table view.
  const myMat = matFor(mine);
  if (app.tableView) renderTableView(used);
  else {
    place($('#myArea'), myMat);
    for (const stage of $$('.tv-stage')) stage.replaceChildren();
  }
  renderMat(myMat, mine, used);

  // Someone else's mat, opened from their edge.
  const focusP = !app.tableView && app.focus ? playerById(app.focus) : null;
  $('#focusArea').hidden = !focusP;
  if (focusP) {
    place($('#focusArea .focus-stage'), matFor(focusP));
    renderMat(matFor(focusP), focusP, used);
    renderFocusBar(focusP);
  } else $('#focusArea .focus-stage').replaceChildren();

  forgetMats(new Set(s.players.map((p) => p.id)));
  renderHand(mine, used);
  renderLife(mine);
  $('#game').style.setProperty('--my-seat', mine.color);
  $('#codeLabel').textContent = s.code;

  // Cards that left every place we show.
  for (const [id, el] of cardEls) {
    if (used.has(id)) continue;
    if (before?.has(id) && !handoff.thrown.has(id)) depart(el, id, before.get(id));
    el.remove();
    cardEls.delete(id);
  }

  if (before) animate(before, used, mine);
  handoff.dropRects.clear();
  handoff.thrown.clear();
  for (const [id, el] of cardEls) if (id !== handoff.carrying) el.classList.remove('lifted');
  prevCounts = new Map(s.players.map((p) => [p.id, { ...p.counts }]));
  preloadTable();
  refreshSheet(true);
  renderLog();
}

function place(parent, child) {
  if (child.parentElement !== parent) parent.replaceChildren(child);
}

// ---------- Animating changes ----------
function animate(before, used, mine) {
  const myPrev = prevCounts.get(mine.id);
  let draws = 0;
  for (const id of used) {
    const el = cardEls.get(id);
    if (!el?.isConnected || id === handoff.carrying) continue;
    if (before.has(id)) {
      glideFrom(el, before.get(id), { ms: handoff.dropRects.has(id) ? 320 : 420 });
      continue;
    }
    const hit = findCard(id);
    if (!hit) continue;
    const { card, player, zone } = hit;
    const prev = prevCounts.get(player.id);
    const libDrop = handoff.libraryDrop;
    // A card dragged off the top of a library lands where it was dropped.
    if (libDrop && card.owner === mine.id && myPrev && mine.counts.library < myPrev.library) {
      glideFrom(el, libDrop.rect, { ms: 300, flip: zone !== 'battlefield' || !card.faceDown });
      libDrop.ghost?.remove();
      handoff.libraryDrop = null;
      continue;
    }
    // Drawn: flies face down from the library and turns over into the hand.
    if (zone === 'hand' && player.id === mine.id && myPrev && mine.counts.library < myPrev.library) {
      const from = libraryRect(mine.id);
      if (from) {
        glideFrom(el, from, { ms: 640, delay: draws * 120, arc: 40, flip: true });
        draws++;
        continue;
      }
    }
    // Sent over from another player: slides in from their side of the table.
    const key = `${id}:${card.sentAt}`;
    if (card.from && card.from !== player.id && Date.now() - card.sentAt < 4000 && !arrived.has(key)) {
      arrived.add(key);
      const from = edgeRect(card.from, el);
      if (from) {
        glideFrom(el, from, { ms: 620, spin: (Math.random() - 0.5) * 30 });
        continue;
      }
    }
    // Off the top of a library (milled, put onto the battlefield).
    if (prev && player.counts.library < prev.library) {
      const from = libraryRect(player.id);
      if (from) { glideFrom(el, from, { ms: 460, flip: !card.faceDown }); continue; }
    }
    if (!reduceMotion.matches) el.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
  }
}

// A card left everything we show: send a copy of it toward wherever it went.
function depart(el, id, rect) {
  const hit = findCard(id);
  const mine = me();
  if (hit && hit.player.id !== mine.id) {
    const to = edgeRect(hit.player.id, el);
    if (to) return flyGhost(rect, el, to, { ms: 560 });
  }
  // Into a library or a hand we can't see: work out whose from the counts.
  for (const p of app.s.players) {
    const was = prevCounts.get(p.id);
    if (!was) continue;
    if (p.counts.library > was.library) {
      const lib = libraryRect(p.id);
      if (lib) return flyGhost(rect, el, lib, { ms: 420, flipDown: true, fadeOut: false });
      const to = edgeRect(p.id, el);
      if (to) return flyGhost(rect, el, to, { ms: 560, flipDown: true });
    }
    if (p.id !== mine.id && p.counts.hand > was.hand) {
      const to = edgeRect(p.id, el);
      if (to) return flyGhost(rect, el, to, { ms: 560, flipDown: true });
    }
  }
  if (!hit) flyGhost(rect, el, rect, { ms: 260 }); // a token leaving play just fades
}

// A card-sized box at another player's side of the screen: their edge, or
// their seat in the table view.
export function edgeRect(playerId, el) {
  const p = playerById(playerId);
  if (!p || p.id === app.s.you) return null;
  const w = (el?.getBoundingClientRect().width || 80) * 0.8;
  const h = w * 88 / 63;
  let r;
  if (app.tableView) r = $(`.tv-cell[data-player="${p.id}"] .tv-frame`)?.getBoundingClientRect();
  else r = $(`.edge[data-player="${p.id}"]`)?.getBoundingClientRect();
  if (!r || !r.width) {
    // No edge for them (two players and they're beside us, say): use the screen side.
    const rel = relOf(p);
    const W = innerWidth, H = innerHeight;
    r = rel === 1 ? new DOMRect(-w, H / 2, 0, 0) : rel === 3 ? new DOMRect(W + w, H / 2, 0, 0) : new DOMRect(W / 2, -h, 0, 0);
  }
  return new DOMRect(r.left + r.width / 2 - w / 2, r.top + r.height / 2 - h / 2, w, h);
}

// ---------- Edges ----------
// Each edge of the screen faces the player sitting on that side.
function renderEdges() {
  for (const rel of [1, 2, 3]) {
    const el = $(`.edge[data-rel="${rel}"]`);
    const p = playerAtRel(rel);
    el.classList.toggle('empty', !p);
    el.classList.toggle('open', !!p && app.focus === p.id);
    if (!p) {
      delete el.dataset.player;
      el.innerHTML = `<span class="edge-empty">Empty seat</span>`;
      continue;
    }
    el.dataset.player = p.id;
    el.style.setProperty('--seat', p.color);
    const label = `<span class="dot"></span><b class="nm">${esc(p.name)}</b>
      <span class="edge-life${p.life <= 5 ? ' low' : ''}">${p.life}</span>
      <span class="meta">Hand ${p.counts.hand}${p.connected ? '' : ' · away'}</span>`;
    if (el.dataset.sig !== label) {
      el.dataset.sig = label;
      el.innerHTML = `<div class="edge-cloth"></div><div class="edge-label">${label}</div>`;
    }
    const cloth = el.querySelector('.edge-cloth');
    cloth.style.backgroundImage = p.mat ? `url("${picUrl(p.id, 'mat', p.mat)}")` : '';
  }
}

function renderFocusBar(p) {
  const bar = $('#focusArea .focus-bar');
  bar.style.setProperty('--seat', p.color);
  bar.dataset.player = p.id;
  $('.nm', bar).textContent = p.name;
  $('.sub', bar).textContent = `Hand ${p.counts.hand} · Library ${p.counts.library}${p.connected ? '' : ' · away'}`;
  const v = $('.life-val', bar);
  v.textContent = p.life;
  v.classList.toggle('low', p.life <= 5);
}

// ---------- Table view ----------
function renderTableView(used) {
  const cells = $$('.tv-cell');
  TV_SEATS.forEach((rel, i) => {
    const cell = cells[i];
    const p = rel === 0 ? me() : playerAtRel(rel);
    cell.classList.toggle('empty', !p);
    cell.classList.toggle('mine', rel === 0);
    const stage = $('.tv-stage', cell);
    if (!p) {
      delete cell.dataset.player;
      stage.replaceChildren();
      return;
    }
    cell.dataset.player = p.id;
    cell.style.setProperty('--seat', p.color);
    $('.nm', cell).textContent = p.name + (rel === 0 ? ' (you)' : '');
    $('.sub', cell).textContent = rel === 0 ? '' : `Hand ${p.counts.hand}${p.connected ? '' : ' · away'}`;
    const v = $('.life-val', cell);
    v.textContent = p.life;
    v.classList.toggle('low', p.life <= 5);
    $('.cmd', cell).innerHTML = cmdChips(p);
    const mat = matFor(p);
    place(stage, mat);
    if (rel !== 0) renderMat(mat, p, used);
  });
  layoutTableView();
}

// Each seat's mat is laid out at the size of the full-screen mat and then
// shrunk to fit, so it looks exactly like it does on its owner's tablet.
export function layoutTableView() {
  if (!app.tableView) return;
  const area = $('#myArea').getBoundingClientRect();
  const W = area.width, H = area.height;
  for (const frame of $$('.tv-frame')) {
    const stage = $('.tv-stage', frame);
    const k = Math.min(frame.clientWidth / W, frame.clientHeight / H);
    Object.assign(stage.style, {
      width: W + 'px', height: H + 'px',
      left: (frame.clientWidth - W * k) / 2 + 'px', top: (frame.clientHeight - H * k) / 2 + 'px',
      transform: `scale(${k})`,
    });
  }
}

// ---------- Hand ----------
export function renderHand(mine, used) {
  const hand = $('#hand');
  const list = mine.zones.hand;
  $('#handCount').textContent = list.length;
  $('#handBar').classList.toggle('closed', !app.handOpen);
  $('#handBar').classList.toggle('none', !list.length);
  const want = list.map((c) => {
    used.add(c.id);
    return paintCard(cardElement(c.id), c, 'hand');
  });
  const have = [...hand.children];
  if (have.length !== want.length || have.some((el, i) => el !== want[i])) {
    for (const el of want) hand.append(el);
  }
  layoutHand();
}

// Fans the hand out. `gapAt` leaves room where a carried card would go in.
export function layoutHand(gapAt = -1) {
  const hand = $('#hand');
  const cards = [...hand.children].filter((el) => !el.classList.contains('lifted'));
  const n = cards.length + (gapAt >= 0 ? 1 : 0);
  const W = hand.clientWidth;
  const cw = parseFloat(getComputedStyle(hand).getPropertyValue('--hcw')) || 90;
  const step = Math.min(cw * 0.78, (W * 0.92 - cw) / Math.max(1, n - 1));
  const span = step * (n - 1);
  const mid = (n - 1) / 2;
  const angleStep = Math.min(4.5, 36 / Math.max(1, n));
  let slot = 0;
  for (const el of cards) {
    if (slot === gapAt) slot++;
    const off = slot - mid;
    el.style.setProperty('--hx', (W - span - cw) / 2 + slot * step + 'px');
    el.style.setProperty('--hy', Math.abs(off) ** 2 * Math.min(2.2, 30 / n) + 'px');
    el.style.setProperty('--turn', off * angleStep + 'deg');
    el.style.zIndex = slot + 1;
    slot++;
  }
}

// Where in the hand a card let go at screen x would go.
export function handIndexAt(x) {
  const cards = [...$('#hand').children].filter((el) => !el.classList.contains('lifted'));
  let i = 0;
  for (const el of cards) {
    const r = el.getBoundingClientRect();
    if (x > r.left + r.width / 2) i++;
  }
  return i;
}

// ---------- Life ----------
export function cmdChips(p) {
  const all = app.s.players.flatMap((o) => (o.id === p.id ? [] : o.commanders.map((c) => ({ ...c, color: o.color }))));
  return all.filter((c) => p.cmdDamage[c.id]).map((c) => {
    const n = p.cmdDamage[c.id];
    return `<span class="cmd-chip${n >= 21 ? ' lethal' : ''}" style="--seat:${c.color}" title="Commander damage from ${esc(c.name)}"><i></i>${n}</span>`;
  }).join('');
}

function renderLife(mine) {
  const val = $('#lifeVal');
  val.textContent = mine.life;
  $('#lifePuck').classList.toggle('low', mine.life <= 5);
  $('#lifeDock .cmd').innerHTML = cmdChips(mine);
  if (lastLife !== null && lastLife !== mine.life && !reduceMotion.matches) {
    $('#lifePuck').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
  }
  lastLife = mine.life;
}

// ---------- Log ----------
let logSig = '';
function renderLog() {
  const log = app.s.log;
  const sig = log.length + ':' + (log[log.length - 1]?.t || 0) + (log[log.length - 1]?.text || '');
  if (sig === logSig) return;
  logSig = sig;
  $('#logList').innerHTML = log.slice().reverse().map((l) => {
    const t = new Date(l.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `<li><time>${t}</time>${esc(l.text)}</li>`;
  }).join('');
}

export function resetGameView() {
  prevCounts = new Map();
  lastLife = null;
  for (const el of cardEls.values()) el.remove();
  cardEls.clear();
  forgetMats(new Set());
}

export { others };
