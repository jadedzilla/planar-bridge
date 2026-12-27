// Planar Bridge prototype client (no build step, no framework).
'use strict';

const $ = (sel, el = document) => el.querySelector(sel);
const ZONE_LABEL = { library: 'Library', hand: 'Hand', battlefield: 'Battlefield', graveyard: 'Graveyard', exile: 'Exile', command: 'Command zone' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Line icons, drawn on a 24px grid (see .icon)
const icon = (d) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = {
  close: icon('M6 6l12 12M18 6L6 18'), check: icon('M5 12.5l4.5 4.5L19 7.5'), down: icon('M6 9l6 6 6-6'),
  minus: icon('M6 12h12'), plus: icon('M12 6v12M6 12h12'),
  // zones
  library: icon('M5 8h9v12H5zM9 4h10v13'), hand: icon('M4 9l5-2 4 11-5 2zM11 6h5v11'), battlefield: icon('M4 5h16v14H4zM4 12h16'),
  graveyard: icon('M7 20v-9a5 5 0 0 1 10 0v9zM5 20h14M10 12h4'), exile: icon('M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.5 6.500l11 11'), command: icon('M4 17l-1-9 5 4 4-7 4 7 5-4-1 9zM4 20h16'),
};

const app = {
  ws: null,
  queue: [],
  retry: 0,
  code: null,
  playerId: null,
  s: null, // latest table state from server
  library: null, // my library contents while searching it
  cardEls: new Map(),
  matEls: new Map(),
  focus: null, // opponent whose full playmat is open
  shuffleSeen: new Map(), // player id -> shuffle count last shown
  settled: new Map(), // card id -> time it was dropped by hand here (no glide)
  drops: new Map(), // card id -> where it was let go, until the table catches up
  lastLife: null,
};

// ---------- Connection ----------
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  app.ws = ws;
  ws.onopen = () => {
    app.retry = 0;
    banner(null);
    if (app.code && app.playerId) rawSend({ type: 'join', code: app.code, playerId: app.playerId });
    while (app.queue.length) rawSend(app.queue.shift());
  };
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    if (app.code) banner('Connection lost. Reconnecting…');
    setTimeout(connect, Math.min(8000, 400 * 2 ** app.retry++));
  };
}
function rawSend(msg) { app.ws.send(JSON.stringify(msg)); }
function send(msg) {
  if (app.ws && app.ws.readyState === 1) rawSend(msg);
  else app.queue.push(msg);
}

function onMessage(msg) {
  if (msg.type === 'joined') {
    app.code = msg.code;
    app.playerId = msg.playerId;
    app.matChecked = false;
    try { localStorage.setItem('ps:' + msg.code, msg.playerId); } catch {}
    history.replaceState(null, '', '/s/' + msg.code);
    $('#landing').hidden = true;
    $('#game').hidden = false;
    $('#codeLabel').textContent = msg.code;
  } else if (msg.type === 'state') {
    app.s = msg.state;
    render();
    preloadTableImages();
    if (app.pendingDeck) bringPendingDeck();
    bringSavedPlaymat();
    if (app.library && sheetKind === 'library') send({ type: 'searchLibrary', quiet: true });
  } else if (msg.type === 'library') {
    app.library = msg.cards;
    if (sheetKind === 'library') renderLibrarySheet();
  } else if (msg.type === 'error') {
    if (!$('#game').hidden && app.s) toast(msg.error);
    else showLanding(msg.error);
    if (!app.s) { app.code = null; app.playerId = null; app.pendingDeck = null; }
  } else if (msg.type === 'left') {
    try { localStorage.removeItem('ps:' + app.code); } catch {}
    app.code = null; app.playerId = null; app.s = null;
    location.href = '/';
  }
}

// ---------- Landing ----------
function showLanding(err) {
  $('#game').hidden = true;
  $('#landing').hidden = false;
  $('#landingError').textContent = err || '';
}
function savedName() { try { return localStorage.getItem('ps:name') || ''; } catch { return ''; } }
function rememberName(n) { try { localStorage.setItem('ps:name', n); } catch {} }

$('#createBtn').onclick = () => {
  const name = $('#nameInput').value.trim();
  rememberName(name);
  app.pendingDeck = pickedDeck();
  send({ type: 'create', name, startingLife: Number($('[name="life"]:checked').value) });
};
$('#joinBtn').onclick = () => {
  const name = $('#nameInput').value.trim();
  const code = $('#codeInput').value.trim().toUpperCase();
  if (!code) return ($('#landingError').textContent = 'Enter the 5 letter table code.');
  rememberName(name);
  let pid = null;
  try { pid = localStorage.getItem('ps:' + code); } catch {}
  app.pendingDeck = pickedDeck();
  send({ type: 'join', code, name, playerId: pid });
};
$('#codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#joinBtn').click(); });

function boot() {
  $('#nameInput').value = savedName();
  renderLandingDecks();
  fillDeckColors();
  const m = location.pathname.match(/^\/s\/([A-Za-z0-9]{5})/);
  if (m) {
    const code = m[1].toUpperCase();
    let pid = null;
    try { pid = localStorage.getItem('ps:' + code); } catch {}
    $('#codeInput').value = code;
    $('#modeJoin').checked = true;
    if (pid) { app.code = code; app.playerId = pid; return connect(); } // join is sent on open
  }
  showLanding();
  connect();
}

// ---------- Helpers ----------
function me() { return app.s && app.s.players.find((p) => p.id === app.s.you); }
function playerById(id) { return app.s && app.s.players.find((p) => p.id === id); }
function findCard(id) {
  if (!app.s) return null;
  for (const p of app.s.players) {
    for (const z of ['hand', 'battlefield', 'graveyard', 'exile', 'command']) {
      const c = (p.zones[z] || []).find((x) => x.id === id);
      if (c) return { card: c, player: p, zone: z };
    }
  }
  const lib = app.library && app.library.find((x) => x.id === id);
  if (lib) return { card: lib, player: me(), zone: 'library' };
  return null;
}
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2600);
}
function banner(text) {
  $('#banner').hidden = !text;
  $('#banner').textContent = text || '';
}

// ---------- Rendering ----------
// One tablet per player, sitting around a real table. The other players' boards
// run along the top in the order they sit: left, across, right. My battlefield
// is in the middle, with my life, hand and zones along the bottom.
function relOf(p, from = me()) { return (p.pos - from.pos + 4) % 4; }
function playerAtRel(rel) { const m = me(); return app.s.players.find((p) => p !== m && relOf(p, m) === rel); }

function render() {
  const s = app.s;
  const mine = me();
  if (!s || !mine) return;
  const used = new Set();
  if (app.focus && !playerById(app.focus)) app.focus = null;
  const before = snapshotCards();
  app.snap = before;

  for (const rel of [1, 2, 3]) updateSeat($(`.seat[data-rel="${rel}"]`), playerAtRel(rel), rel);

  // My board, and everyone's in the table view
  const myMat = matFor(mine);
  const cells = [...document.querySelectorAll('.tv-cell')];
  if (app.tableView) {
    syncChildren($('#myArea'), []);
    TV_SEATS.forEach((rel, i) => {
      const p = rel === 0 ? mine : playerAtRel(rel);
      syncChildren(cells[i], p ? [matFor(p)] : []);
      if (p && rel) updateMat(matFor(p), p, used);
    });
  } else {
    cells.forEach((c) => syncChildren(c, []));
    syncChildren($('#myArea'), [myMat]);
  }

  // An opponent's board, opened over my battlefield
  const focusP = app.focus && playerById(app.focus);
  const focus = $('#focusArea');
  focus.hidden = !focusP;
  if (focusP) {
    const mat = matFor(focusP);
    syncChildren(focus, [mat]);
    updateMat(mat, focusP, used);
  } else syncChildren(focus, []);
  updateMat(myMat, mine, used);
  // My playmat fills the screen, under the glass
  setWall(mine.mat ? matUrl(mine) : '');
  $('#myLife').innerHTML = `<span>${mine.life}</span>${commanderOn() ? `<span class="cmdr">${ICON.command}${worstCommander(mine)}</span>` : ''}`;
  lifeButton($('#myLife'), mine);
  if (app.lastLife != null && app.lastLife !== mine.life) replay($('#myLife'), 'bump');
  app.lastLife = mine.life;
  $('#meCard').style.setProperty('--seat', mine.color);

  for (const [id, mat] of app.matEls) {
    if (!playerById(id)) { mat.remove(); app.matEls.delete(id); }
  }

  // My hand
  const hand = $('#hand');
  $('#handCount').textContent = mine.zones.hand.length;
  $('#handBar').dataset.player = mine.id;
  syncChildren(hand, mine.zones.hand.map((c) => cardEl(c, 'hand', mine, used)));
  layoutHand();

  // Drop cards we no longer show anywhere
  for (const [id, el] of app.cardEls) {
    if (used.has(id)) continue;
    const was = before.get(id);
    if (was) animateDeparture(el, id, was);
    el.remove();
    app.cardEls.delete(id);
  }
  glideCards(before, mine);
  app.prevCounts = new Map(s.players.map((p) => [p.id, { ...p.counts }]));
  app.snap = null;

  if (sheetKind === 'log') renderLog();
  if (sheetKind === 'card') renderCardSheet();
  if (sheetKind === 'pile') renderPileSheet();
  if (sheetKind === 'seating') renderSeatingSheet();
  if (sheetKind === 'cmdr') renderCommanderSheet();
  if (window.syncGlass) window.syncGlass();
}

// ---------- Table view ----------
// Every board at once, laid out like the table seen from above: me in the
// bottom-left seat, then clockwise the player on my left, the one across and
// the one on my right. Cards in sight glide to their new places.
const TV_SEATS = [1, 2, 0, 3]; // top-left, top-right, bottom-left, bottom-right
function setTableView(on) {
  if (!app.s || on === !!app.tableView) return;
  app.focus = null;
  closeSheet();
  app.tableView = on;
  $('#game').classList.toggle('table-mode', on);
  $('#tableView').hidden = !on;
  $('.nav [data-act="table"]').setAttribute('aria-pressed', String(on));
  app.tvSwitching = true;
  render();
  app.tvSwitching = false;
}
window.addEventListener('resize', () => app.s && !drag && render());

function matFor(p) {
  let mat = app.matEls.get(p.id);
  if (!mat) { mat = createMat(p); app.matEls.set(p.id, mat); }
  return mat;
}

// Opening an opponent's board grows it out of their seat; closing just reveals
// my battlefield again.
function setFocus(id) {
  app.focus = app.focus === id ? null : id;
  render();
  if (!app.focus) return;
  const area = $('#focusArea');
  if (reduceMotion.matches || !area.animate) return;
  const to = area.getBoundingClientRect();
  const from = $(`.seat[data-player="${app.focus}"]`).getBoundingClientRect();
  area.animate([
    { transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0 },
    { transformOrigin: '0 0', transform: 'none', opacity: 1 },
  ], { duration: 280, easing: 'cubic-bezier(.3,.7,.2,1)' });
}

const SEAT_SIDE = { 1: 'on your left', 2: 'across from you', 3: 'on your right' };
// Drawn again on every change, so it is kept apart from the seat's glass
function seatBody(el) {
  let body = $('.seat-body', el);
  if (!body) { body = document.createElement('div'); body.className = 'seat-body'; el.append(body); }
  return body;
}
function updateSeat(el, p, rel) {
  el.classList.toggle('empty', !p);
  setMatArt(el, p);
  if (!p) {
    for (const k of ['drop', 'player', 'zone']) delete el.dataset[k];
    el.removeAttribute('aria-expanded');
    el.style.removeProperty('--seat');
    const invite = rel === 2 && app.s.players.length < 4;
    el.dataset.invite = invite ? '1' : '';
    el.setAttribute('aria-label', invite ? `Share invite link, code ${app.code}` : `Empty seat ${SEAT_SIDE[rel]}. Set seating`);
    seatBody(el).innerHTML = invite ? `Invite with code<b>${esc(app.code)}</b>` : 'Empty seat';
    return;
  }
  el.dataset.drop = '1';
  el.dataset.zone = 'battlefield';
  el.dataset.player = p.id;
  el.style.setProperty('--seat', p.color);
  el.setAttribute('aria-expanded', String(app.focus === p.id));
  el.setAttribute('aria-label', `${p.name}, ${SEAT_SIDE[rel]}, ${p.life} life,${worstCommander(p) ? ` ${worstCommander(p)} commander damage,` : ''} ${p.counts.hand} in hand, ${p.counts.battlefield} on the battlefield${p.connected ? '' : ', offline'}. Open board`);
  seatBody(el).innerHTML = `<div class="seat-head"><span class="token">${p.life}</span><span class="seat-name cut">${esc(p.name)}</span>
    <span class="seat-sub">${cmdrNote(p)}${p.connected ? `Hand ${p.counts.hand}` : 'Offline'}</span></div><div class="mini"></div>`;
  // Their battlefield in miniature, each card where it really lies
  const mini = $('.mini', el);
  if (!mini.clientWidth) return;
  mini.style.setProperty('--card-w', cardWidthFor(mini).toFixed(1) + 'px');
  mini.innerHTML = p.zones.battlefield.map((c) => {
    const owner = playerById(c.owner);
    const back = !c.name || c.faceDown;
    const src = c.transformed && c.back ? c.back : c.img;
    const guest = owner && owner.id !== p.id;
    const css = `${cardPlace(c)}${guest ? `--owner:${owner.color};` : ''}${back ? (owner && owner.cardBack ? `--card-back:url('${backUrl(owner)}');` : '') : src ? `background-image:url('${esc(src)}');` : ''}`;
    return `<i class="${back ? 'back ' : ''}${c.tapped ? 'tapped ' : ''}${guest ? 'guest' : ''}" style="${css}"></i>`;
  }).join('');
}

document.querySelectorAll('.seat').forEach((el) => {
  el.addEventListener('click', () => {
    if (drag) return;
    if (el.dataset.player) setFocus(el.dataset.player);
    else if (el.dataset.invite) $('#inviteBtn').click();
    else openSeatingSheet();
  });
});

// A card's place is kept as a share of the free space, so it is wholly in view
// on every screen, whatever the board's shape.
const CARD_RATIO = 88 / 63;
function cardPlace(c) {
  return `left:calc((100% - var(--card-w)) * ${(+c.x).toFixed(4)});top:calc((100% - var(--card-w) * ${CARD_RATIO.toFixed(4)}) * ${(+c.y).toFixed(4)});`;
}
// How wide cards are on a battlefield, whatever its size and shape.
function cardWidthFor(bf) {
  const w = bf.clientWidth, h = bf.clientHeight;
  return Math.max(12, Math.min(144, Math.sqrt(w * h) * 0.14, (h * 0.42) / CARD_RATIO, w * 0.25));
}

// Where a card sent by another player should land on the receiver's playmat:
// near the receiver's edge that faces the sender.
function landingSpot(sender, receiver) {
  const rel = relOf(sender, receiver);
  const r = Math.random();
  if (rel === 1) return { x: 0.03 + r * 0.08, y: 0.2 + Math.random() * 0.45 };
  if (rel === 3) return { x: 0.8 + r * 0.08, y: 0.2 + Math.random() * 0.45 };
  return { x: 0.25 + r * 0.45, y: 0.03 + Math.random() * 0.06 };
}

// Where a player's board is on this screen. My own cards come from below when
// my board is out of sight.
function seatPoint(pid) {
  const el = pid !== app.s.you && $(app.tableView ? `.tv-cell .mat[data-player="${pid}"]` : `.seat[data-player="${pid}"]`);
  const r = el && el.getBoundingClientRect();
  if (r && r.width) return { x: r.left + r.width / 2, y: r.top + r.height / 2, near: true };
  return { x: innerWidth / 2, y: innerHeight * 1.3 };
}

// A card that came from a mat this tablet can't see slides in from that mat's
// side. Cards that were already in sight glide across instead (glideCards), and
// a card you carried over yourself already landed where you let go of it.
const arrived = new Set();
function maybeAnimateArrival(el, c, holder) {
  if (!c.from || c.from === holder.id) return;
  if (app.drops.has(c.id) || app.settled.has(c.id) || (app.snap && app.snap.has(c.id))) return;
  const key = c.id + ':' + c.sentAt;
  if (arrived.has(key)) return;
  arrived.add(key);
  if (Date.now() - c.sentAt > 3000 || !el.animate || reduceMotion.matches || app.tvSwitching) return;
  requestAnimationFrame(() => {
    const p = el.isConnected && seatPoint(c.from);
    const r = el.getBoundingClientRect();
    if (!p || !r.width) return;
    const dx = p.x - (r.left + r.width / 2);
    const dy = p.y - (r.top + r.height / 2);
    el.animate([
      { translate: `${dx}px ${dy}px`, scale: p.near ? '0.4' : '1', opacity: p.near ? 0 : 0.6, zIndex: 50 },
      { translate: '0px 0px', scale: '1', opacity: 1, zIndex: 50 },
    ], { duration: p.near ? 460 : 560, easing: 'cubic-bezier(.15,.85,.25,1)' });
  });
}

// A card that left for a mat this tablet can't see slides off toward it.
function animateDeparture(el, id, was) {
  if (app.drops.has(id) || app.settled.has(id) || reduceMotion.matches || app.tvSwitching || !el.animate) return;
  const to = destinationOf(id, was.holder);
  if (!to || to === was.holder) return;
  const p = seatPoint(to);
  if (!p) return;
  const g = el.cloneNode(true);
  g.classList.add('ghost', 'leaving');
  g.classList.remove('tapped', 'dragging-src', 'lifted');
  Object.assign(g.style, { left: was.x - was.w / 2 + 'px', top: was.y - was.h / 2 + 'px', width: was.w + 'px', height: was.h + 'px', transform: `rotate(${was.turn}deg)`, visibility: '', transition: 'none' });
  document.body.appendChild(g);
  const dx = p.x - was.x, dy = p.y - was.y;
  g.animate([
    { transform: `rotate(${was.turn}deg)`, opacity: 1 },
    { transform: `translate(${dx}px, ${dy}px) rotate(${was.turn}deg) scale(${p.near ? 0.4 : 0.9})`, opacity: p.near ? 0 : 1 },
  ], { duration: p.near ? 460 : 520, easing: 'cubic-bezier(.45,.05,.6,1)', fill: 'forwards' }).onfinish = () => g.remove();
}

// Which player a card went to. Cards still in sight say so; one that went into
// a hand or library this tablet can't see is placed by whose pile grew.
function destinationOf(id, from) {
  const now = findCard(id);
  if (now) return now.player.id;
  if (!app.prevCounts) return null;
  const grew = app.s.players.filter((p) => {
    const was = app.prevCounts.get(p.id);
    return was && ['hand', 'library'].some((z) => p.counts[z] > was[z]);
  });
  return grew.length === 1 ? grew[0].id : null;
}

function syncChildren(parent, els) {
  els.forEach((el, i) => { if (parent.children[i] !== el) parent.insertBefore(el, parent.children[i] || null); });
  while (parent.children.length > els.length) parent.lastElementChild.remove();
}

function createMat(p) {
  const mat = document.createElement('section');
  mat.className = 'mat';
  mat.dataset.player = p.id;
  const pile = (z, label) => `<div class="pile ${z}" role="button" tabindex="0" data-drop="1" data-zone="${z}" data-player="${p.id}"><div class="spot">${ICON[z]}${z === 'library' ? '<div class="library-back"></div>' : '<div class="slot"></div>'}<span class="count"></span></div><span class="pile-label">${label}</span></div>`;
  mat.innerHTML = `
    <div class="mat-head">
      <b class="nm cut"></b><span class="hand-badge" data-drop="1" data-zone="hand" data-player="${p.id}"></span>
      <div class="life">
        <button class="btn round" data-life="-1">${ICON.minus}</button><button class="token val"></button><button class="btn round" data-life="1">${ICON.plus}</button>
      </div>
      <button class="btn round mat-close" aria-label="Back to my board">${ICON.close}</button>
    </div>
    <div class="mat-body"><div class="mat-inner">
      <div class="battlefield" data-drop="1" data-zone="battlefield" data-player="${p.id}"></div>
      <div class="zones">${pile('command', 'Command')}${pile('library', 'Library')}${pile('graveyard', 'Grave<span class="long">yard</span>')}${pile('exile', 'Exile')}</div>
    </div></div>`;
  mat.querySelectorAll('[data-life]').forEach((b) => {
    b.onclick = () => send({ type: 'life', playerId: p.id, delta: Number(b.dataset.life) });
  });
  $('.life .val', mat).onclick = () => openCommanderSheet(p.id);
  $('.mat-close', mat).onclick = () => setFocus(p.id);
  const bf = $('.battlefield', mat);
  if (window.ResizeObserver) new ResizeObserver(() => sizeCards(mat)).observe(bf);
  return mat;
}
function sizeCards(mat) {
  const bf = $('.battlefield', mat);
  if (bf.clientWidth && bf.clientHeight) mat.style.setProperty('--card-w', cardWidthFor(bf).toFixed(1) + 'px');
}

const darkMode = matchMedia('(prefers-color-scheme: dark)');
let wallUrl = '';
function setWall(url = wallUrl) {
  wallUrl = url;
  const src = url || (darkMode.matches ? '/table-dark.svg' : '/table-light.svg');
  if ($('#wall').getAttribute('src') !== src) $('#wall').src = src;
}
$('#wall').onerror = () => { if (wallUrl) setWall(''); };
darkMode.addEventListener('change', () => setWall());
setWall();
function matUrl(p) { return `/mat/${encodeURIComponent(app.code)}/${encodeURIComponent(p.id)}?v=${p.mat}`; }
function setMatArt(el, p) {
  const on = !!(p && p.mat);
  el.classList.toggle('has-art', on);
  if (on) el.style.setProperty('--mat-img', `url("${matUrl(p)}")`);
  else el.style.removeProperty('--mat-img');
}

const cardsText = (n) => `${n} card${n === 1 ? '' : 's'}`;
function updateMat(mat, p, used) {
  const isMe = p.id === app.s.you;
  setMatArt(mat, p);
  mat.classList.toggle('me', isMe);
  mat.style.setProperty('--seat', p.color);
  $('.nm', mat).textContent = isMe ? 'You' : p.name;
  $('.life .val', mat).textContent = p.life;
  lifeButton($('.life .val', mat), p);
  $('[data-life="-1"]', mat).setAttribute('aria-label', `${p.name}: lose 1 life`);
  $('[data-life="1"]', mat).setAttribute('aria-label', `${p.name}: gain 1 life`);
  $('.hand-badge', mat).innerHTML = `${cmdrNote(p)}Hand ${p.counts.hand}${p.connected ? '' : ', offline'}`;
  $('.hand-badge', mat).hidden = isMe;
  sizeCards(mat);

  const bf = $('.battlefield', mat);
  bf.dataset.empty = p.zones.battlefield.length ? '' : (isMe ? 'Drag cards here to play them' : `${p.name}'s battlefield`);
  syncChildren(bf, p.zones.battlefield.map((c) => cardEl(c, 'battlefield', p, used)));

  const lib = $('.pile.library', mat);
  lib.classList.toggle('mine', isMe);
  const whose = isMe ? 'Your' : `${p.name}'s`;
  lib.setAttribute('aria-label', `${whose} library, ${cardsText(p.counts.library)}`);
  const back = $('.library-back', lib);
  setBackArt(back, p);
  back.style.visibility = p.counts.library ? 'visible' : 'hidden';
  $('.count', lib).textContent = p.counts.library;
  // Riffle the stack whenever this player shuffles (seen on every tablet).
  const seen = app.shuffleSeen.get(p.id);
  if (seen != null && p.shuffles > seen) replay(back, 'shuffling');
  app.shuffleSeen.set(p.id, p.shuffles);

  // Command zone: shown for players whose deck has a commander.
  $('.pile.command', mat).hidden = !p.hasCommander;
  for (const z of ['graveyard', 'exile', 'command']) {
    const pile = $('.pile.' + z, mat);
    const list = p.zones[z];
    $('.count', pile).textContent = list.length || '';
    const slot = $('.slot', pile);
    const top = list.length ? cardEl(list[list.length - 1], z, p, used) : null;
    syncChildren(slot, top ? [top] : []);
    pile.setAttribute('aria-label', `${whose} ${ZONE_LABEL[z].toLowerCase()}, ${cardsText(list.length)}`);
    if (top) top.tabIndex = -1; // the pile is the stop, not its top card
  }
}

// ---------- Physical feel: stacks, glides, replays ----------
// Restart a CSS animation class, even if it's already running.
function replay(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function snapshotCards() {
  const snap = new Map();
  for (const [id, el] of app.cardEls) {
    if (!el.isConnected) continue;
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    const at = el.closest('[data-player]');
    snap.set(id, { x: r.left + r.width / 2, y: r.top + r.height / 2, w: el.offsetWidth, h: el.offsetHeight, turn: cardTurn(el), holder: at && at.dataset.player });
  }
  const lib = app.matEls.get(app.s && app.s.you);
  const back = lib && $('.library-back', lib);
  if (back && back.isConnected) {
    const r = back.getBoundingClientRect();
    snap.set('LIBRARY', { x: r.left + r.width / 2, y: r.top + r.height / 2, w: back.offsetWidth });
  }
  return snap;
}

// Cards slide from where they were to where they are now, instead of jumping.
// Cards new to my hand while my library shrank are drawn: they come off the deck.
// Cards just let go of: glide from the release point into place, then drop the ghost.
function settleDrops() {
  for (const [id, dp] of app.drops) {
    app.drops.delete(id);
    app.settled.set(id, performance.now());
    const el = app.cardEls.get(id) || dp.src;
    dp.ghost.remove();
    dp.src.classList.remove('dragging-src');
    dp.src.style.visibility = '';
    el.style.visibility = '';
    if (!el.isConnected || reduceMotion.matches || !el.animate) continue;
    const r = el.getBoundingClientRect();
    const dx = dp.x - (r.left + r.width / 2);
    const dy = dp.y - (r.top + r.height / 2);
    const s = el.offsetWidth ? dp.w / el.offsetWidth : 1;
    const turn = dp.rot - cardTurn(el);
    el.animate([
      { translate: `${dx}px ${dy}px`, scale: String(s), rotate: `${turn}deg`, zIndex: 50 },
      { translate: '0px 0px', scale: '1', rotate: '0deg', zIndex: 50 },
    ], { duration: 260, easing: 'cubic-bezier(.2,.8,.25,1)' });
  }
}

function glideCards(before, mine) {
  settleDrops();
  // app.s already holds the new state by now, so remember the library's size ourselves.
  const libBefore = app.libCount;
  app.libCount = mine.counts.library;
  if (reduceMotion.matches || !Element.prototype.animate) return;
  const now = performance.now();
  for (const [id, t] of app.settled) if (now - t > 1200) app.settled.delete(id);
  const lib = before.get('LIBRARY');
  const drew = lib && libBefore > mine.counts.library;
  const hand = new Map(mine.zones.hand.map((c) => [c.id, c]));
  let flights = 0;
  for (const [id, el] of app.cardEls) {
    if (!el.isConnected || app.settled.has(id)) continue;
    const from = before.get(id);
    if (!from) {
      // New to my hand while my library shrank: it was drawn off the deck.
      if (drew && hand.has(id)) flyDrawnCard(el, hand.get(id), lib, flights++);
      continue;
    }
    const r = el.getBoundingClientRect();
    const dx = from.x - (r.left + r.width / 2);
    const dy = from.y - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < 3) continue;
    const s = from.w && el.offsetWidth ? from.w / el.offsetWidth : 1;
    el.animate(
      [{ translate: `${dx}px ${dy}px`, scale: String(s) }, { translate: '0px 0px', scale: '1' }],
      { duration: 300, easing: 'cubic-bezier(.25,.8,.3,1)' }
    );
  }
}

// Drawing a card: it lifts off the top of the library face down, arcs across
// the table into its place in the fan, and turns face up as it joins the hand.
// Only this tablet shows my hand, so nobody else sees the face.
// Several cards at once (draw 7) leave the deck one after another.
const DRAW_MS = 620;
const DRAW_GAP_MS = 120;
function flyDrawnCard(el, c, lib, i) {
  const r = el.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!w || !h) return;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const turn = cardTurn(el);
  const dx = lib.x - cx, dy = lib.y - cy;
  const s0 = lib.w ? lib.w / w : 1;

  const fly = document.createElement('div');
  fly.className = 'draw-flight';
  fly.innerHTML = '<div class="df-turn"><div class="card df-front"><span class="cname"></span><img alt="" draggable="false"></div><div class="card back df-back"></div></div>';
  Object.assign(fly.style, { left: cx - w / 2 + 'px', top: cy - h / 2 + 'px', width: w + 'px', height: h + 'px' });
  const owner = playerById(c.owner);
  if (owner) fly.style.setProperty('--owner-sleeve', owner.color);
  setBackArt(fly, owner);
  const front = fly.querySelector('.df-front');
  const img = front.querySelector('img');
  const src = c.transformed && c.back ? c.back : c.img;
  front.querySelector('.cname').textContent = c.name || '';
  if (src) { img.onerror = () => { img.style.visibility = 'hidden'; }; img.src = src; }
  else img.style.visibility = 'hidden';
  document.body.appendChild(fly);

  el.classList.add('incoming');
  const delay = i * DRAW_GAP_MS;
  // One continuous sweep: a gentle curve from the deck into the fan, timed by a
  // single easing so it never slows down partway. It rises toward you (grows a
  // little) through the middle of the flight and tilts as it goes.
  const lift = Math.min(70, h * 0.45);
  const cxp = dx * 0.5, cyp = dy * 0.5 - lift; // control point of the curve
  const steps = 24, frames = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps, u = 1 - t, bump = Math.sin(Math.PI * t);
    const x = u * u * dx + 2 * u * t * cxp;
    const y = u * u * dy + 2 * u * t * cyp;
    frames.push({
      translate: `${x.toFixed(1)}px ${y.toFixed(1)}px`,
      scale: (s0 + (1 - s0) * t + 0.14 * bump).toFixed(3),
      rotate: `${(turn * t - 7 * bump).toFixed(2)}deg`,
    });
  }
  const timing = { duration: DRAW_MS, delay, fill: 'both', easing: 'cubic-bezier(.4,.1,.2,1)' };
  const path = fly.animate(frames, timing);
  // The turn over runs on the same clock: it starts once the card is off the
  // deck and is face up just before it settles.
  fly.firstChild.animate([
    { transform: 'perspective(900px) rotateY(180deg)', offset: 0 },
    { transform: 'perspective(900px) rotateY(180deg)', offset: 0.22, easing: 'cubic-bezier(.45,0,.55,1)' },
    { transform: 'perspective(900px) rotateY(0deg)', offset: 0.82 },
    { transform: 'perspective(900px) rotateY(0deg)', offset: 1 },
  ], timing);

  const land = () => {
    fly.remove();
    el.classList.remove('incoming');
    if (!el.isConnected) return;
    // If the hand shifted while it was in the air (another draw, a card played),
    // finish with a short slide into the new spot.
    const n = el.getBoundingClientRect();
    const ox = cx - (n.left + n.width / 2), oy = cy - (n.top + n.height / 2);
    if (Math.hypot(ox, oy) > 3) el.animate([{ translate: `${ox}px ${oy}px` }, { translate: '0px 0px' }], { duration: 180, easing: 'ease-out' });
  };
  path.onfinish = path.oncancel = land;
}

function makeCardEl() {
  const el = document.createElement('div');
  el.className = 'card';
  el.setAttribute('role', 'button');
  el.innerHTML = '<span class="cname"></span><img alt="" draggable="false" loading="lazy"><span class="foil"></span>';
  // If an image fails, fall back to showing the card name.
  el.querySelector('img').onerror = function () { this.style.visibility = 'hidden'; };
  return el;
}

// ---------- Foil ----------
// A foil card lying on the table keeps its sheen still unless something changes
// how light hits it: the mouse moving over that card, tilting the tablet, or
// carrying the card (see paintGhost, which adds its momentum tilt).
// Mouse over a foil card: the sheen follows the pointer across that card only.
let hoverFoil = null;
document.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  const el = !drag && e.target.closest && e.target.closest('.card[data-finish]:not(.ghost)');
  const card = el && el.dataset.finish ? el : null;
  if (hoverFoil && hoverFoil !== card) { hoverFoil.style.setProperty('--hx', '0'); hoverFoil.style.setProperty('--hy', '0'); }
  hoverFoil = card;
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty('--hx', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
  card.style.setProperty('--hy', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
}, { passive: true });
// Tilting the tablet turns every foil card's sheen, relative to how it was held.
let tiltBase = null;
addEventListener('deviceorientation', (e) => {
  if (e.beta == null || e.gamma == null) return;
  if (!tiltBase) tiltBase = { b: e.beta, g: e.gamma };
  tiltBase.b += (e.beta - tiltBase.b) * 0.004; tiltBase.g += (e.gamma - tiltBase.g) * 0.004; // re-centre slowly
  const clamp = (v) => Math.max(-1, Math.min(1, v));
  document.documentElement.style.setProperty('--dev-x', clamp((e.gamma - tiltBase.g) / 25).toFixed(3));
  document.documentElement.style.setProperty('--dev-y', clamp((e.beta - tiltBase.b) / 25).toFixed(3));
});
// iPad and iPhone only share motion after a tap asks for it.
if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
  addEventListener('pointerup', () => { DeviceOrientationEvent.requestPermission().catch(() => {}); }, { once: true });
}

// Every tablet keeps both faces of each card on the playmats (battlefields),
// and every card back at the table, loaded and decoded ahead of time. Then a flip, transform or
// turn face up/down shows the new side straight away instead of popping in.
// (A face-down card's front is hidden from other players, so theirs can only
// load once it's turned up.)
const OFFICIAL_BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
const preloaded = new Map(); // url -> Image, held so the decoded picture stays ready
function preloadTableImages() {
  const s = app.s;
  if (!s) return;
  const want = new Set([OFFICIAL_BACK]);
  for (const p of s.players) {
    if (p.cardBack) want.add(new URL(backUrl(p), location.href).href);
    for (const c of (p.zones && p.zones.battlefield) || []) {
      if (c.img) want.add(c.img);
      if (c.back) want.add(c.back);
    }
  }
  for (const url of want) {
    if (preloaded.has(url)) continue;
    const im = new Image();
    im.decoding = 'async';
    im.src = url;
    if (im.decode) im.decode().catch(() => {});
    preloaded.set(url, im);
  }
  // Let go of cards that have left the playmats (hand, graveyard, library, a new deck).
  for (const url of preloaded.keys()) if (!want.has(url)) preloaded.delete(url);
}

// Fill a card element from the card's view data.
function paintCard(el, c, zone, holder) {
  el.dataset.cardId = c.id;
  el.dataset.zone = zone;
  const hidden = !c.name || (zone === 'battlefield' && c.faceDown);
  setBackArt(el, playerById(c.owner));
  el.classList.toggle('tapped', zone === 'battlefield' && !!c.tapped);
  const img = el.querySelector('img');
  const src = c.transformed && c.back ? c.back : c.img;
  const peek = zone === 'battlefield' && !!c.faceDown && !!c.name;
  // What's printed on the side facing up: the card image, or the back.
  const showFace = () => {
    el.classList.toggle('back', hidden);
    el.classList.toggle('facedown-peek', peek);
    if (!hidden && src && img.getAttribute('src') !== src) img.src = src;
    if (!src) img.removeAttribute('src');
    img.style.visibility = src ? '' : 'hidden';
    el.querySelector('.cname').textContent = hidden ? '' : c.name || '';
    el.dataset.finish = !hidden && c.finish ? c.finish : '';
    el.title = hidden ? 'Hidden card' : c.name;
  };
  // Turning a card over (transforming a double-faced card, or face down / up)
  // flips it on the table. The old side stays up until the card is edge-on,
  // exactly halfway, and the new side shows from there.
  const face = hidden ? 'back' : (c.transformed && c.back ? 'second' : 'front');
  const flipped = el.dataset.face && el.dataset.face !== face && el.isConnected && el.dataset.cardId === c.id;
  el.dataset.face = face;
  if (el.flipping) {
    el.flipping.showFace = showFace; // mid-flip: the latest side goes up at the halfway point
  } else if (flipped && el.animate && !reduceMotion.matches) {
    if (!hidden && src) new Image().src = src; // have the new side ready by the halfway point
    const flip = { showFace };
    el.flipping = flip;
    const half = el.animate([{ rotate: 'y 0deg' }, { rotate: 'y 90deg' }], { duration: 160, easing: 'ease-in' });
    half.onfinish = half.oncancel = () => {
      flip.showFace();
      el.flipping = null;
      el.animate([{ rotate: 'y -90deg' }, { rotate: 'y 0deg' }], { duration: 160, easing: 'ease-out' });
    };
  } else showFace();

  el.tabIndex = 0;
  el.setAttribute('aria-label', [
    hidden ? (c.name ? `${c.name}, face down` : 'Hidden card') : c.name,
    zone === 'battlefield' && c.tapped ? 'tapped' : '',
    zone === 'battlefield' && c.counters ? `${c.counters > 0 ? '+' : ''}${c.counters} counters` : '',
  ].filter(Boolean).join(', '));

  let ctr = el.querySelector('.ctr');
  if (zone === 'battlefield' && c.counters) {
    if (!ctr) { ctr = document.createElement('span'); ctr.className = 'ctr'; el.appendChild(ctr); }
    ctr.textContent = c.counters > 0 ? '+' + c.counters : c.counters;
  } else if (ctr) ctr.remove();

  // Coloured dot = someone else's card sitting on this playmat.
  let dot = el.querySelector('.owner-dot');
  const owner = playerById(c.owner);
  if (owner) el.style.setProperty('--owner-sleeve', owner.color);
  if (holder && owner && owner.id !== holder.id) {
    if (!dot) { dot = document.createElement('span'); dot.className = 'owner-dot'; el.appendChild(dot); }
    el.style.setProperty('--owner', owner.color);
    dot.title = `Owned by ${owner.name}`;
  } else if (dot) dot.remove();

  if (zone === 'battlefield') {
    const at = cardPlace(c).split(/left:|;top:|;/);
    el.style.left = at[1];
    el.style.top = at[2];
  } else {
    el.style.left = el.style.top = '';
  }
}

function cardEl(c, zone, holder, used) {
  let el = app.cardEls.get(c.id);
  if (!el) { el = makeCardEl(); app.cardEls.set(c.id, el); }
  used.add(c.id);
  paintCard(el, c, zone, holder);
  if (zone === 'battlefield' || zone === 'hand') maybeAnimateArrival(el, c, holder);
  return el;
}

// Overlap hand cards so they always fit on one row.
function layoutHand() {
  const hand = $('#hand');
  const n = hand.children.length;
  if (!n) return;
  const cw = hand.children[0].getBoundingClientRect().width || 70;
  const pad = getComputedStyle(hand);
  const avail = hand.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
  const needed = n * (cw + 8);
  const overlap = needed > avail ? -Math.min(cw * 0.75, (needed - avail) / Math.max(1, n - 1) - 8) : 8;
  hand.style.setProperty('--overlap', overlap + 'px');
}
window.addEventListener('resize', layoutHand);

function openLog() {
  openSheet('log', `${sheetHead('Game log')}<ul class="log" id="logList"></ul>`);
  renderLog();
}
function renderLog() {
  $('#logList').innerHTML = app.s.log.slice().reverse().map((l) => {
    const t = new Date(l.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `<li><span class="t">${t}</span>${esc(l.text)}</li>`;
  }).join('');
}

// ---------- Drag and drop (mouse + touch via pointer events) ----------
let drag = null;
const LONG_PRESS_MS = 480;

document.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  const cardNode = e.target.closest('.card[data-card-id]');
  const libNode = !cardNode && e.target.closest('.pile.library.mine');
  if (!cardNode && !libNode) return;
  const src = cardNode || libNode.querySelector('.library-back');
  const rect = src.getBoundingClientRect();
  drag = {
    src,
    node: cardNode || libNode,
    id: cardNode ? cardNode.dataset.cardId : 'LIBRARY_TOP',
    fromLibrary: !cardNode,
    pointerId: e.pointerId,
    sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY,
    offX: e.clientX - rect.left, offY: e.clientY - rect.top,
    w: src.offsetWidth, h: src.offsetHeight,
    started: false,
    long: false,
    samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }],
  };
  drag.timer = setTimeout(() => {
    if (drag && !drag.started) { drag.long = true; const d = drag; drag = null; onLongPress(d); }
  }, LONG_PRESS_MS);
});

document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) {
    if (!drag && e.pointerType === 'mouse') hoverPreview(e);
    return;
  }
  drag.x = e.clientX; drag.y = e.clientY;
  const now = performance.now();
  drag.samples.push({ x: e.clientX, y: e.clientY, t: now });
  while (drag.samples.length > 2 && now - drag.samples[0].t > 100) drag.samples.shift();
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 7) return;
    startDrag();
  }
  e.preventDefault();
  const t = dropTargetAt(e.clientX, e.clientY);
  highlight(t);
  sizeGhostFor(drag, t);
  placeGhost(drag, e.clientX, e.clientY, t);
  spreadHand(drag, t, e.clientX);
}, { passive: false });

document.addEventListener('pointerup', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const d = drag;
  drag = null;
  clearTimeout(d.timer);
  if (d.started) {
    d.samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    spreadHand(d, null);
    if (!tryFlick(d)) finishDrag(d, e.clientX, e.clientY);
  } else onClick(d);
});
document.addEventListener('pointercancel', () => {
  if (!drag) return;
  clearTimeout(drag.timer);
  cleanupDrag(drag);
  drag = null;
});
document.addEventListener('contextmenu', (e) => {
  const cardNode = e.target.closest('.card[data-card-id]');
  if (!cardNode && !e.target.closest('.pile')) return;
  e.preventDefault();
  if (drag) { clearTimeout(drag.timer); cleanupDrag(drag); drag = null; }
  if (cardNode) openCardMenu(cardNode.dataset.cardId);
  else onPileClick(e.target.closest('.pile'));
});

function startDrag() {
  drag.started = true;
  clearTimeout(drag.timer);
  hidePreview();
  const ghost = drag.fromLibrary ? document.createElement('div') : drag.src.cloneNode(true);
  ghost.className = drag.fromLibrary ? 'card back ghost' : drag.src.className + ' ghost';
  if (drag.fromLibrary) setBackArt(ghost, me());
  ghost.classList.remove('tapped');
  ghost.style.width = drag.w + 'px';
  ghost.style.height = drag.h + 'px';
  // Start exactly where the card lies (same size and turn), with the pointer as the
  // pivot, so picking it up lifts and straightens it instead of jumping.
  const r = drag.src.getBoundingClientRect();
  const gx = r.left + r.width / 2 - drag.w / 2;
  const gy = r.top + r.height / 2 - drag.h / 2;
  drag.ox = drag.sx - gx; drag.oy = drag.sy - gy;
  ghost.style.left = drag.x - drag.ox + 'px';
  ghost.style.top = drag.y - drag.oy + 'px';
  ghost.style.transformOrigin = `${drag.ox}px ${drag.oy}px`;
  drag.rot0 = cardTurn(drag.src);
  ghost.style.transform = `rotate(${drag.rot0}deg)`;
  // Foil sheen starts exactly as it looked on the table, then shifts as the card travels.
  ghost.style.setProperty('--fx0', (drag.x / innerWidth).toFixed(3));
  ghost.style.setProperty('--fy0', (drag.y / innerHeight).toFixed(3));
  ghost.style.setProperty('--fx', (drag.x / innerWidth).toFixed(3));
  ghost.style.setProperty('--fy', (drag.y / innerHeight).toFixed(3));
  document.body.appendChild(ghost);
  drag.ghost = ghost;
  drag.size = drag.w;
  void ghost.offsetWidth;
  ghost.classList.add('lifted');
  sizeGhostFor(drag, null);
  const held = drag;
  requestAnimationFrame(() => tiltLoop(held));
  drag.src.classList.add('dragging-src');
  // Dragging from inside a pile viewer: close the sheet so the table is reachable.
  if (drag.src.closest('#sheet')) closeSheet();
}

// How far a card is turned where it lies: tapped, or fanned in the hand.
function cardTurn(el) {
  if (el.classList.contains('tapped')) return 90;
  return 0;
}

// The size a card has in a given area, so a carried card can match it.
function cardWidthIn(t) {
  if (!t) return null;
  if (t.id === 'handBar') return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hand-cw')) || null;
  const spot = $('.spot', t);
  if (spot) return spot.offsetWidth;
  const bf = t.classList.contains('seat') ? $('.mini', t) : t;
  return bf && bf.clientWidth && t.dataset.zone === 'battlefield' ? cardWidthFor(bf) : null;
}

// A carried card is held a little bigger than it lies (lifted toward you), and
// eases to the size of whatever area it's over.
const LIFT = 1.18;
function sizeGhostFor(d, t) {
  const tw = cardWidthIn(t);
  if (tw) d.size = tw;
  // Over a pile it settles to the pile's exact size; elsewhere it's held lifted.
  const onPile = t && t.classList.contains('pile') && commandOk(d, t);
  const s = (d.size / d.w) * (onPile ? 1 : LIFT);
  d.scale = s;
  paintGhost(d);
}

// A carried card leans with its momentum: the leading edge dips toward the
// table, then settles when you stop.
// The ghost's transform transition smooths every change, so it eases like a
// real card in the air.
const TILT_MAX = 20; // degrees
function paintGhost(d) {
  const t = d.snap ? { x: 0, y: 0 } : d.tilt || { x: 0, y: 0 };
  // The carried card's tilt also turns its foil sheen.
  d.ghost.style.setProperty('--tilt-x', (t.y / TILT_MAX).toFixed(3));
  d.ghost.style.setProperty('--tilt-y', (-t.x / TILT_MAX).toFixed(3));
  // The tilt is in screen directions and pivots on the card's centre, separate
  // from the small turn a card gets when picked up (none once snapped to a pile).
  const cx = (d.scale * (d.w / 2 - d.ox)).toFixed(1), cy = (d.scale * (d.h / 2 - d.oy)).toFixed(1);
  const turn = d.snap ? 0 : 2;
  d.ghost.style.transform = `translate(${cx}px, ${cy}px) perspective(700px) rotateX(${t.x.toFixed(2)}deg) rotateY(${t.y.toFixed(2)}deg) translate(${-cx}px, ${-cy}px) rotate(${turn}deg) scale(${d.scale.toFixed(3)})`;
}

// Over a pile (graveyard, exile, library, command zone) the carried card lets go
// of the finger and glides onto the pile's spot, square and the same size, so
// you can see exactly where it will land. Moving off the pile glides it back.
function placeGhost(d, x, y, t) {
  const g = d.ghost;
  const spot = t && t.classList.contains('pile') && t.querySelector('.spot');
  const was = d.snap;
  d.snap = spot && commandOk(d, t) ? spot : null;
  if (d.snap) {
    const r = d.snap.getBoundingClientRect();
    // The card scales around the finger, so place it so its scaled centre sits on the spot's centre.
    g.style.left = r.left + r.width / 2 - d.ox - d.scale * (d.w / 2 - d.ox) + 'px';
    g.style.top = r.top + r.height / 2 - d.oy - d.scale * (d.h / 2 - d.oy) + 'px';
  } else {
    g.style.left = x - d.ox + 'px';
    g.style.top = y - d.oy + 'px';
  }
  g.style.setProperty('--fx', (x / innerWidth).toFixed(3));
  g.style.setProperty('--fy', (y / innerHeight).toFixed(3));
  if (!!d.snap !== !!was || (d.snap && d.snap !== was)) {
    // Glide for a moment when snapping on or off; otherwise follow the finger exactly.
    g.classList.add('snapping');
    clearTimeout(d.snapTimer);
    if (!d.snap) d.snapTimer = setTimeout(() => g.classList.remove('snapping'), 180);
    paintGhost(d);
  }
}

// Carrying a card over your hand: the cards part where it would go in.
function spreadHand(d, t, x) {
  const hand = $('#hand');
  const cards = [...hand.children];
  if (!t || t.id !== 'handBar') {
    if (hand.classList.contains('parting')) { hand.classList.remove('parting'); cards.forEach((c) => c.style.removeProperty('--dx')); }
    return;
  }
  const others = cards.filter((c) => c !== d.src);
  let idx = others.findIndex((c) => { const r = c.getBoundingClientRect(); return x < r.left + r.width / 2; });
  if (idx < 0) idx = others.length;
  const cw = others[0] ? others[0].offsetWidth : 70;
  const gap = cw * 0.55;
  hand.classList.add('parting');
  others.forEach((c, i) => c.style.setProperty('--dx', (i < idx ? -gap / 2 : gap / 2).toFixed(1) + 'px'));
  if (cards.includes(d.src)) d.src.style.setProperty('--dx', '0px');
}
function tiltLoop(d) {
  if (!d || drag !== d || !d.ghost || reduceMotion.matches) return;
  const now = performance.now();
  const sm = d.samples;
  let vx = 0, vy = 0;
  if (sm.length > 1 && now - sm[sm.length - 1].t < 60) {
    const a = sm[0], b = sm[sm.length - 1];
    const dt = Math.max(16, b.t - a.t);
    vx = (b.x - a.x) / dt; vy = (b.y - a.y) / dt; // px per ms
  }
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  // Where the finger holds the card: held above centre, sideways motion swings the bottom back.
  const want = { x: clamp(-vy * 12, TILT_MAX), y: clamp(vx * 12, TILT_MAX) };
  const t = d.tilt || (d.tilt = { x: 0, y: 0 });
  if (Math.abs(want.x - t.x) + Math.abs(want.y - t.y) > 0.15) {
    t.x = want.x; t.y = want.y;
    paintGhost(d);
  }
  requestAnimationFrame(() => tiltLoop(d));
}

function dropTargetAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return el && el.closest('[data-drop]');
}
let lastHl = null;
function highlight(t) {
  if (lastHl === t) return;
  if (lastHl) lastHl.classList.remove('drop-hover');
  lastHl = t;
  if (t) t.classList.add('drop-hover');
}
function cleanupDrag(d) {
  spreadHand(d, null);
  if (d.ghost) d.ghost.remove();
  d.src.classList.remove('dragging-src');
  highlight(null);
}

// ---------- Flick to send ----------
// A fast swipe that ends with the card still moving sends it to the player
// sitting in that direction (left, across or right).
const FLICK_SPEED = 0.9; // px per ms, measured over the last ~100ms before release
function tryFlick(d) {
  const a = d.samples[0];
  const b = d.samples[d.samples.length - 1];
  const dt = Math.max(1, b.t - a.t);
  const vx = (b.x - a.x) / dt;
  const vy = (b.y - a.y) / dt;
  const speed = Math.hypot(vx, vy);
  if (speed < FLICK_SPEED || b.t - a.t > 160) return false;
  if (app.tableView) return false; // every mat is in reach: just drag
  // Don't treat a quick drop onto a specific zone (a pile, the hand) as a flick
  // A quick drop onto a pile or another player's board is a normal drop, not a flick.
  const target = dropTargetAt(b.x, b.y);
  if (target && !(target.dataset.player === app.s.you && ['battlefield', 'hand'].includes(target.dataset.zone))) return false;
  const dirs = { 1: [-1, 0], 2: [0, -1], 3: [1, 0] };
  let best = null;
  let bestDot = 0.55; // within roughly 55 degrees
  for (const rel of [1, 2, 3]) {
    const p = playerAtRel(rel);
    if (!p) continue;
    const dot = (vx * dirs[rel][0] + vy * dirs[rel][1]) / speed;
    if (dot > bestDot) { bestDot = dot; best = p; }
  }
  if (!best) return false;
  sendFlick(d, best);
  return true;
}

function sendFlick(d, to) {
  throwToSeat(d, to);
  const spot = landingSpot(me(), to);
  send({ type: 'move', cardId: d.id, toPlayer: to.id, toZone: 'battlefield', x: spot.x, y: spot.y });
  toast(`Sent to ${to.name}`);
}

// The card flies to that player's seat and shrinks into their board.
function throwToSeat(d, to) {
  highlight(null);
  const g = d.ghost;
  const p = seatPoint(to.id);
  const r = g.getBoundingClientRect();
  d.src.style.visibility = 'hidden';
  app.settled.set(d.id, performance.now());
  const finish = () => {
    g.remove();
    d.src.classList.remove('dragging-src');
    d.src.style.visibility = '';
  };
  if (!g.animate || reduceMotion.matches) return finish();
  g.style.transition = 'none';
  g.style.transformOrigin = 'center';
  g.animate([
    { translate: '0px 0px', scale: '1', opacity: 1 },
    { translate: `${p.x - (r.left + r.width / 2)}px ${p.y - (r.top + r.height / 2)}px`, scale: '0.3', opacity: 0.4 },
  ], { duration: 320, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'forwards' }).onfinish = finish;
}

// Put a carried card back where it came from, smoothly (nowhere to drop it).
function returnGhost(d) {
  highlight(null);
  const g = d.ghost;
  if (!g || !g.animate || reduceMotion.matches) return cleanupDrag(d);
  const r = d.src.getBoundingClientRect();
  const gx = r.left + r.width / 2 - d.w / 2;
  const gy = r.top + r.height / 2 - d.h / 2;
  g.style.transition = 'none';
  g.animate([
    { transform: g.style.transform },
    { transform: `translate(${gx - parseFloat(g.style.left)}px, ${gy - parseFloat(g.style.top)}px) rotate(${d.rot0}deg) scale(1)` },
  ], { duration: 260, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'forwards' }).onfinish = () => cleanupDrag(d);
}

// Hand the carried card over to the real one: remember where (and how big and
// turned) it was let go, so the real card glides from there into its new spot.
function releaseGhost(d) {
  highlight(null);
  const g = d.ghost;
  const r = g.getBoundingClientRect();
  const drop = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: d.w * d.scale, rot: 2, ghost: g, src: d.src, t: performance.now() };
  d.src.style.visibility = 'hidden';
  app.drops.set(d.id, drop);
  // If no table update arrives (e.g. the move was refused), settle back anyway.
  setTimeout(() => { if (app.drops.get(d.id) === drop) { app.drops.delete(d.id); d.src.style.visibility = ''; returnGhost(d); } }, 1500);
}

function finishDrag(d, x, y) {
  const target = dropTargetAt(x, y);
  if (!target || d.fromLibrary) {
    if (!target) return returnGhost(d);
    cleanupDrag(d);
  } else if (!commandOk(d, target)) {
    returnGhost(d);
    return toast('Only your commander goes in your command zone.');
  } else releaseGhost(d);
  if (!target) return;
  // Where the card's top-left lands, at the size it will have there.
  const k = (cardWidthIn(target) || d.w) / d.w;
  d.offX = d.ox * k; d.offY = d.oy * k;
  const toZone = target.dataset.zone;
  const toPlayer = target.dataset.player;
  const msg = { type: 'move', cardId: d.id, toPlayer, toZone };
  const bf = target.classList.contains('seat') ? $('.mini', target) : target;
  if (toZone === 'battlefield' && !bf.clientWidth) {
    // No miniature on small screens: land it on their side facing me
    Object.assign(msg, landingSpot(me(), playerById(toPlayer)));
  } else if (toZone === 'battlefield') {
    const r = bf.getBoundingClientRect();
    const cw = cardWidthFor(bf);
    msg.x = Math.max(0, Math.min(1, (x - d.offX - r.left) / (r.width - cw)));
    msg.y = Math.max(0, Math.min(1, (y - d.offY - r.top) / (r.height - cw * CARD_RATIO)));
    // Move it locally right away so it doesn't snap back while the server answers.
    const local = findCard(d.id);
    if (local && local.zone === 'battlefield' && local.player.id === toPlayer && bf === target) {
      Object.assign(local.card, { x: msg.x, y: msg.y });
      paintCard(d.src, local.card, 'battlefield', local.player);
      bf.appendChild(d.src);
      settleDrops();
    }
  }
  if (toZone === 'hand' && target.id === 'handBar') {
    // Drop position inside my hand sets the order.
    const cards = [...$('#hand').children].filter((c) => c !== d.src);
    const idx = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return x < r.left + r.width / 2; });
    msg.index = idx < 0 ? cards.length : idx;
  }
  send(msg);
}

// Only commanders move in or out of the command zone (the server checks too).
function commandOk(d, target) {
  const into = target.dataset.zone === 'command';
  const outOf = d.node.closest && d.node.closest('.pile.command');
  if (!into && !outOf) return true;
  if (d.fromLibrary) return false;
  const f = findCard(d.id);
  return !!(f && f.card.commander && (!into || target.dataset.player === f.card.owner));
}

function onClick(d) {
  if (d.fromLibrary) return send({ type: 'draw', n: 1 });
  const zone = d.node.dataset.zone;
  if (d.node.closest('.pile')) return onPileClick(d.node.closest('.pile'));
  if (d.node.closest('#sheet')) return openCardMenu(d.id);
  if (zone === 'battlefield') return send({ type: 'tap', cardId: d.id });
  openCardMenu(d.id);
}
function onLongPress(d) {
  if (navigator.vibrate) try { navigator.vibrate(15); } catch {}
  if (d.fromLibrary) return openLibraryMenu();
  if (d.node.closest('.pile') && !d.node.closest('#sheet')) return onPileClick(d.node.closest('.pile'));
  openCardMenu(d.id);
}

// Clicks on piles that aren't on a card (empty pile, library of others)
document.addEventListener('click', (e) => {
  const pile = e.target.closest('.pile');
  if (!pile || e.target.closest('.card') || pile.classList.contains('mine')) return;
  onPileClick(pile);
});
function onPileClick(pile) {
  const pid = pile.dataset.player;
  const zone = pile.dataset.zone;
  if (zone === 'library') {
    if (pid === app.s.you) openLibraryMenu();
    else toast(`${playerById(pid).name}'s library: ${playerById(pid).counts.library} cards`);
    return;
  }
  openPileSheet(pid, zone);
}

// ---------- Hover preview (desktop) ----------
function hoverPreview(e) {
  const c = e.target.closest && e.target.closest('.card[data-card-id]');
  const img = c && !c.classList.contains('back') && c.querySelector('img').getAttribute('src');
  if (!img || !matchMedia('(hover: hover) and (min-width: 600px)').matches) return hidePreview();
  const p = $('#preview');
  const pi = p.querySelector('img');
  if (pi.getAttribute('src') !== img) pi.src = img;
  p.classList.toggle('left', e.clientX > innerWidth / 2);
  p.hidden = false;
}
function hidePreview() { $('#preview').hidden = true; }

// ---------- Sheets ----------
let sheetKind = null;
let sheetData = null;
let sheetOpener = null; // what had the focus before, to give it back on close
// Every sheet starts the same way: its title, and one button that closes it.
function sheetHead(title, close = 'Close') {
  return `<div class="sheet-head"><h2 id="sheetTitle">${title}</h2><button class="btn${close === 'Close' ? ' round' : ''}" data-close${close === 'Close' ? ' aria-label="Close"' : ''}>${close === 'Close' ? ICON.close : close}</button></div>`;
}
function openSheet(kind, html, data) {
  if ($('#sheetWrap').hidden) sheetOpener = document.activeElement;
  sheetKind = kind;
  sheetData = data || null;
  $('#sheet').innerHTML = html;
  $('#sheetWrap').hidden = false;
  $('#sheet').scrollTop = 0;
  $('#sheet').focus({ preventScroll: true });
  hidePreview();
}
function closeSheet() {
  const wasOpen = !$('#sheetWrap').hidden;
  $('#sheetWrap').hidden = true;
  if (wasOpen && sheetOpener && sheetOpener.isConnected) sheetOpener.focus({ preventScroll: true });
  sheetOpener = null;
  if (sheetKind === 'library') app.library = null;
  sheetKind = null;
  sheetData = null;
}
$('#sheetWrap').addEventListener('click', (e) => {
  if (e.target.id === 'sheetWrap' || e.target.closest('[data-close]')) closeSheet();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#sheetWrap').hidden) return closeSheet();
    if (app.focus) return setFocus(app.focus);
  }
  // Tab stays inside an open sheet
  if (e.key === 'Tab' && !$('#sheetWrap').hidden) {
    const sheet = $('#sheet');
    const stops = [...sheet.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter((el) => !el.disabled && el.checkVisibility());
    const first = stops[0], last = stops[stops.length - 1];
    const at = document.activeElement;
    if (!first) e.preventDefault();
    else if (!sheet.contains(at) || (e.shiftKey ? at === first || at === sheet : at === last)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  }
  // Bands, piles and cards aren't native buttons, so give them the button keys.
  // On a card that opens its menu, which can send it to any zone or player.
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.seat, .pile, .card')) {
    e.preventDefault();
    if (e.target.matches('.card')) openCardMenu(e.target.dataset.cardId);
    else if (e.target.matches('.pile')) onPileClick(e.target);
    else e.target.click();
  }
});

// Sheets that follow the table are drawn again on every change. Call before,
// then call what it returns after, to keep the focus on the same control.
function keepSheetFocus() {
  const at = document.activeElement;
  const sheet = $('#sheet');
  if (!sheet.contains(at) || at === sheet) return () => {};
  const keys = ['cardId', 'seat', 'rel', 'close', 'op', 'to', 'move', 'bottom', 'delta', 'from', 'slot'].filter((k) => k in at.dataset);
  const attr = (k) => k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  const sel = at.id ? '#' + at.id : keys.map((k) => `[data-${attr(k)}="${at.dataset[k]}"]`).join('');
  return () => ((sel && $(sel, sheet)) || sheet).focus({ preventScroll: true });
}

// One card: what it can do, then where it can go. Pick whose zones first, then
// the zone. The panel follows the table, so counters can be changed in a row.
function openCardMenu(cardId) {
  if (!findCard(cardId)) return;
  openSheet('card', '', { cardId, to: app.s.you });
  renderCardSheet();
}
function renderCardSheet() {
  const { cardId } = sheetData;
  const found = findCard(cardId);
  if (!found) return closeSheet();
  const { card: c, zone, player: holder } = found;
  if (!playerById(sheetData.to)) sheetData.to = app.s.you;
  const to = playerById(sheetData.to);
  const visible = !!c.name;
  const src = (c.transformed && c.back) !== !!sheetData.otherFace && c.back ? c.back : c.img;
  const owner = playerById(c.owner);
  const bf = zone === 'battlefield';
  const mineTo = to.id === app.s.you;
  const players = [me(), ...[1, 2, 3].map(playerAtRel).filter(Boolean)];
  const zones = [
    ['battlefield', 'Battlefield'], ['hand', 'Hand'], ['graveyard', 'Graveyard'], ['exile', 'Exile'],
    ...(c.commander && to.id === c.owner ? [['command', 'Command zone']] : []),
    ['library', 'Top of library'], ['library', 'Bottom of library', 1],
  ].filter(([z]) => z === 'library' || z !== zone || to.id !== holder.id);
  const refocus = keepSheetFocus();
  const sheet = $('#sheet');
  sheet.innerHTML = `
    ${sheetHead(visible ? esc(c.name) : 'Hidden card')}
    <div class="card-top">
      <div class="sheet-card ${visible ? '' : 'back'}" style="${!visible && owner && owner.cardBack ? `--card-back:url('${backUrl(owner)}')` : ''}">${visible && src ? `<img src="${esc(src)}" alt="${esc(c.name)}">` : ''}</div>
      <div class="stack">
        <p class="note">${bf ? 'On' : 'In'} ${holder.id === app.s.you ? 'your' : esc(holder.name) + "'s"} ${ZONE_LABEL[zone].toLowerCase()}${bf && c.faceDown ? ', face down' : ''}.${owner && owner.id !== holder.id ? ` Belongs to ${owner.id === app.s.you ? 'you' : esc(owner.name)}.` : ''}</p>
        ${bf ? `<button class="btn primary" data-op="tap">${c.tapped ? 'Untap' : 'Tap'}</button>
          ${c.back ? '<button class="btn" data-op="flip">Transform</button>' : ''}
          <button class="btn" data-op="faceDown">${c.faceDown ? 'Turn face up' : 'Turn face down'}</button>`
    : `${zone === 'hand' ? `<button class="btn primary" data-move="battlefield" data-player="${app.s.you}">Play</button>` : ''}
          ${c.back && visible ? '<button class="btn" data-op="peekBack">See other face</button>' : ''}`}
      </div>
    </div>
    ${bf ? `<div class="counter"><h3>Counters</h3><div class="row"><button class="btn round" data-op="ctr-" aria-label="Remove a counter">${ICON.minus}</button><b role="status">${c.counters || 0}</b><button class="btn round" data-op="ctr+" aria-label="Add a counter">${ICON.plus}</button></div></div>` : ''}
    <h3>Move to</h3>
    ${players.length > 1 ? `<div class="segments who" role="group" aria-label="Whose zones">${players.map((p) => `<button data-to="${p.id}" aria-pressed="${p.id === to.id}" style="--seat:${p.color}"><span class="token dot"></span><span class="cut">${p.id === app.s.you ? 'You' : esc(p.name)}</span></button>`).join('')}</div>` : ''}
    <div class="list" role="group" aria-label="${mineTo ? 'Your' : esc(to.name) + "'s"} zones">${zones.map(([z, label, bottom]) => `<button data-move="${z}"${bottom ? ' data-bottom="1"' : ''} data-player="${to.id}">${ICON[z]}${label}</button>`).join('')}</div>`;
  refocus();
  sheet.querySelectorAll('[data-to]').forEach((b) => { b.onclick = () => { sheetData.to = b.dataset.to; b.focus(); renderCardSheet(); }; });
  sheet.querySelectorAll('[data-move]').forEach((b) => {
    b.onclick = () => {
      const fromLibrary = zone === 'library';
      send({ type: 'move', cardId, toPlayer: b.dataset.player, toZone: b.dataset.move, bottom: !!b.dataset.bottom });
      if (fromLibrary) { app.library = app.library.filter((x) => x.id !== cardId); return openLibrarySheet(true); }
      closeSheet();
    };
  });
  sheet.querySelectorAll('[data-op]').forEach((b) => {
    b.onclick = () => {
      const op = b.dataset.op;
      if (op === 'peekBack') { sheetData.otherFace = !sheetData.otherFace; return renderCardSheet(); }
      if (op === 'ctr+' || op === 'ctr-') return send({ type: 'counter', cardId, delta: op === 'ctr+' ? 1 : -1 });
      send({ type: op, cardId });
      closeSheet();
    };
  });
}

function openLibraryMenu() {
  const m = me();
  openSheet('libmenu', `
    ${sheetHead('Your library')}
    <p class="muted">${cardsText(m.counts.library)}. Tap your library to draw, or drag it to put the top card anywhere.</p>
    <div class="list">
      <button data-l="draw1">Draw a card</button>
      <button data-l="draw7">Draw 7 cards</button>
      <button data-l="shuffle">Shuffle</button>
      <button data-l="mill">Mill a card</button>
      <button data-l="search">Search library</button>
    </div>`);
  $('#sheet').querySelectorAll('[data-l]').forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.l;
      if (a === 'search') return openLibrarySheet();
      if (a === 'draw1') send({ type: 'draw', n: 1 });
      if (a === 'draw7') send({ type: 'draw', n: 7 });
      if (a === 'shuffle') send({ type: 'shuffle' });
      if (a === 'mill') send({ type: 'mill' });
      closeSheet();
    };
  });
}

function openLibrarySheet(quiet) {
  openSheet('library', `${sheetHead('Your library')}<p class="muted">Loading library…</p>`);
  if (app.library && quiet) renderLibrarySheet();
  send({ type: 'searchLibrary', quiet: !!quiet });
}
function renderLibrarySheet() {
  const sheet = $('#sheet');
  const refocus = keepSheetFocus();
  sheet.innerHTML = `
    ${sheetHead(`Your library (${app.library.length})`, 'Done')}
    <p class="note">Top card first. Only you can see this. Tap a card to move it, or drag it onto the table.</p>
    <button class="btn" id="libShuffle">Shuffle and close</button>
    <div class="card-grid"></div>`;
  const grid = $('.card-grid', sheet);
  for (const c of app.library) {
    const el = makeCardEl();
    paintCard(el, c, 'library', null);
    grid.appendChild(el);
  }
  refocus();
  $('#libShuffle').onclick = () => { send({ type: 'shuffle' }); closeSheet(); };
}

function openPileSheet(pid, zone) {
  openSheet('pile', '', { pid, zone });
  renderPileSheet();
}
function renderPileSheet() {
  const { pid, zone } = sheetData;
  const p = playerById(pid);
  if (!p) return closeSheet();
  const list = p.zones[zone].slice().reverse();
  const sheet = $('#sheet');
  const refocus = keepSheetFocus();
  sheet.innerHTML = `
    ${sheetHead(`${esc(p.id === app.s.you ? 'Your' : p.name + "'s")} ${ZONE_LABEL[zone].toLowerCase()} (${list.length})`)}
    <p class="note">${list.length ? 'Newest first. Tap a card to move it, or drag it onto the table.' : 'No cards here yet.'}</p>

    <div class="card-grid"></div>`;
  const grid = $('.card-grid', sheet);
  for (const c of list) {
    const el = makeCardEl();
    paintCard(el, c, zone, p);
    grid.appendChild(el);
  }
  refocus();
}

// ---------- Deck import ----------
const SAMPLE_DECK = `// Sample: mono-red aggro (60 cards), with some foil (*F*) and etched (*E*) cards
2 Monastery Swiftspear
2 Monastery Swiftspear *F*
3 Goblin Guide
1 Goblin Guide *E*
4 Bloodthirsty Adversary
3 Kumano Faces Kakkazan
1 Kumano Faces Kakkazan *F*
2 Lightning Bolt
2 Lightning Bolt *F*
4 Play with Fire
4 Light Up the Stage
3 Skewer the Critics
1 Skewer the Critics *E*
3 Embercleave
1 Embercleave *E*
1 Fable of the Mirror-Breaker
1 Fable of the Mirror-Breaker *F*
2 Delver of Secrets *F*
16 Mountain
4 Mountain *F*`;

// ---------- Saved decks ----------
// GUESS: decks are saved on this device only (localStorage), with no accounts.
// Each deck keeps its pasted list plus the cards already matched on Scryfall,
// so bringing it to a table is instant and needs no lookups.
function loadDecks() {
  try { return JSON.parse(localStorage.getItem('ps:decks') || '[]').filter((d) => d && d.id && Array.isArray(d.cards)); } catch { return []; }
}
function storeDecks(decks) { localStorage.setItem('ps:decks', JSON.stringify(decks)); }
function deckById(id) { return loadDecks().find((d) => d.id === id) || null; }
function deckSize(d) { return d.cards.reduce((n, c) => n + (c.qty || 1), 0); }
function pickedDeckId() { try { return localStorage.getItem('ps:deckPick') || ''; } catch { return ''; } }
function setPickedDeck(id) { try { localStorage.setItem('ps:deckPick', id || ''); } catch {} }
function pickedDeck() { const id = pickedDeckId(); return id ? deckById(id) : null; }

// Same cards are stored once with a count, to keep storage small.
function packCards(cards) {
  const out = [];
  const byKey = new Map();
  for (const c of cards) {
    const key = [c.name, c.img, c.back, c.commander ? 1 : 0, c.finish || ''].join('|');
    const hit = byKey.get(key);
    if (hit) hit.qty++;
    else { const e = { name: c.name, img: c.img, back: c.back, commander: !!c.commander, qty: 1 }; if (c.finish) e.finish = c.finish; byKey.set(key, e); out.push(e); }
  }
  return out;
}
// With a deck's custom art map, each card also carries the art ids for its faces.
function unpackCards(packed, art) {
  const out = [];
  for (const c of packed) {
    const a = art ? artIdsFor(art, c) : {};
    for (let k = 0; k < (c.qty || 1); k++) out.push({ name: c.name, img: c.img, back: c.back, commander: c.commander, finish: c.finish, ...a });
  }
  return out;
}

function guessDeckName(text, cards) {
  const cmdrs = [...new Set(cards.filter((c) => c.commander).map((c) => c.name))];
  if (cmdrs.length) return cmdrs.join(' & ');
  const first = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const m = first.match(/^(?:\/\/|#)\s*(?:name\s*:\s*)?(.+)$/i);
  if (m) return m[1].slice(0, 60);
  return 'Deck ' + (loadDecks().length + 1);
}

// Returns the saved deck, or throws if the device has no room left.
function saveDeck({ id, name, text, cards, colors, cardBack }) {
  const decks = loadDecks();
  const deck = { id: id || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name.slice(0, 60), text, cards: packCards(cards), colors: colors || null, updated: Date.now() };
  if (cardBack) deck.cardBack = cardBack;
  const i = decks.findIndex((d) => d.id === deck.id);
  // Custom card art is keyed by card name, so it survives editing the list.
  if (i >= 0 && decks[i].art) deck.art = decks[i].art;
  if (i >= 0) decks[i] = deck; else decks.push(deck);
  storeDecks(decks);
  return deck;
}
function deleteDeck(id) {
  storeDecks(loadDecks().filter((d) => d.id !== id));
  if (pickedDeckId() === id) setPickedDeck('');
  pruneArt();
}

const BASICS = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes']);
function faceCardOf(d) {
  return d.cards.find((c) => c.commander && c.img)
    || d.cards.find((c) => c.img && !BASICS.has(norm(c.name).replace(/^snow-covered /, '')))
    || d.cards.find((c) => c.img) || null;
}

// Colour identity in the usual W U B R G order, shown as the official mana
// symbols (from Scryfall) in the deck's top-left corner. Colourless decks get {C}.
// If a symbol can't load, the CSS pip with its letter underneath shows instead.
const COLOR_ORDER = ['W', 'U', 'B', 'R', 'G'];
const COLOR_NAME = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };
function sortColors(set) { return COLOR_ORDER.filter((c) => set.has(c)); }
function manaPips(colors) {
  if (!Array.isArray(colors)) return '';
  const list = colors.length ? colors : ['C'];
  const label = list.map((c) => COLOR_NAME[c]).join(', ');
  return `<span class="deck-pips" role="img" aria-label="${label}" title="${label}">${list.map((c) => `<span class="pip pip-${c}">${c}<img src="https://svgs.scryfall.io/card-symbols/${c}.svg" alt="" draggable="false" onerror="this.remove()"></span>`).join('')}</span>`;
}

// Decks saved before colours were recorded: look their cards up once and store the colours.
let fillingColors = false;
async function fillDeckColors() {
  if (fillingColors) return;
  const todo = loadDecks().filter((d) => !Array.isArray(d.colors));
  if (!todo.length) return;
  fillingColors = true;
  try {
    for (const d of todo) {
      // "Flavor name (Real name)" entries keep the real name in brackets.
      const names = [...new Set(d.cards.map((c) => { const m = c.name.match(/\(([^()]+)\)$/); return (m ? m[1] : c.name).split(' // ')[0]; }))];
      const colors = new Set();
      for (let i = 0; i < names.length; i += 75) {
        const data = await scryfallCollection(names.slice(i, i + 75).map((name) => ({ name })));
        for (const c of data.data || []) for (const x of c.color_identity || []) colors.add(x);
        await sleep(550);
      }
      const all = loadDecks();
      const hit = all.find((x) => x.id === d.id);
      if (!hit) continue;
      hit.colors = sortColors(colors);
      storeDecks(all);
      if (!$('#landing').hidden) renderLandingDecks();
    }
  } catch { /* offline or Scryfall busy: try again next time */ }
  fillingColors = false;
}

function renderLandingDecks() {
  const list = $('#deckList');
  const decks = loadDecks();
  let pick = pickedDeckId();
  if (pick && !decks.some((d) => d.id === pick)) pick = '';
  const tile = (value, art, name, meta) => `
    <label class="deck">
      <input class="sr-only" type="radio" name="deckPick" value="${esc(value)}" ${value === pick ? 'checked' : ''}>
      ${art}<span class="deck-check" aria-hidden="true">${ICON.check}</span>
      <span class="deck-text"><span class="deck-name cut">${name}</span><span class="deck-meta">${meta}</span></span>
    </label>`;
  list.innerHTML = decks.map((d) => {
    const face = faceCardOf(d);
    const art = face && d.art && d.art[artKey(face.name)];
    return tile(d.id, face
      ? `<span class="deck-art"><img src="${esc(face.img)}" alt="" loading="lazy" draggable="false"${art ? ` data-art="${esc(art)}"` : ''}></span>`
      : '<span class="deck-art back"></span>', esc(d.name), `${deckSize(d)} cards ${manaPips(d.colors)}`);
  }).join('') + (decks.length ? tile('', '<span class="deck-art"></span>', 'No deck', 'Load one at the table') : '');
  if (!decks.length) list.innerHTML = '<p class="muted">Import a deck to have it shuffled and ready when you sit down. You can also load one at the table.</p>';
  list.querySelectorAll('img[data-art]').forEach(async (im) => { const u = await artObjectUrl(im.dataset.art); if (u) im.src = u; });
  // What you can do with the picked deck
  const on = decks.find((d) => d.id === pick);
  $('#deckTools').innerHTML = on ? `<h3>${esc(on.name)}</h3><div class="row">
    <button type="button" class="btn" data-deck-edit="${esc(on.id)}">Edit</button>
    <button type="button" class="btn" data-deck-art="${esc(on.id)}">Card art</button>
    <button type="button" class="btn danger" data-deck-del="${esc(on.id)}">Delete</button></div>` : '';
}

$('#deckList').addEventListener('change', (e) => {
  if (e.target.name !== 'deckPick') return;
  setPickedDeck(e.target.value);
  renderLandingDecks();
  $('#deckList :checked').focus({ preventScroll: true });
});
$('#deckPanel').addEventListener('click', (e) => {
  if (e.target.closest('[data-deck-add]')) return openDeckSheet({ mode: 'landing' });
  const edit = e.target.closest('[data-deck-edit]');
  const del = e.target.closest('[data-deck-del]');
  const art = e.target.closest('[data-deck-art]');
  if (!edit && !del && !art) return;
  if (art) return openArtSheet(art.dataset.deckArt);
  if (edit) return openDeckSheet({ mode: 'landing', editId: edit.dataset.deckEdit });
  if (del.dataset.armed) { deleteDeck(del.dataset.deckDel); return renderLandingDecks(); }
  del.dataset.armed = '1';
  del.textContent = 'Delete for good?';
  del.removeAttribute('aria-label');
  setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = 'Delete'; } }, 3000);
});

// Right after sitting down: shuffle in the deck picked on the landing page,
// unless this seat already has cards (rejoining a game in progress).
function bringPendingDeck() {
  const deck = app.pendingDeck;
  const m = me();
  if (!m) return;
  app.pendingDeck = null;
  const owned = Object.values(m.counts || {}).reduce((a, b) => a + b, 0);
  if (owned > 0) return;
  bringDeck(deck, `${deck.name} is shuffled into your library. Tap your library to draw.`);
}

function loadSavedDeck(id) {
  const deck = deckById(id);
  if (!deck) return;
  setPickedDeck(deck.id);
  closeSheet();
  bringDeck(deck, `Loaded ${deck.name} (${deckSize(deck)} cards) and shuffled. Tap your library to draw.`);
}

// mode 'game': load onto the table (and optionally save). mode 'landing': save only.
function openDeckSheet(opts = {}) {
  const mode = opts.mode || 'game';
  const editing = opts.editId ? deckById(opts.editId) : null;
  const decks = mode === 'game' ? loadDecks() : [];
  let saved = '';
  if (editing) saved = editing.text;
  else if (mode === 'game') { try { saved = localStorage.getItem('ps:deck') || ''; } catch {} }
  const savedRows = decks.map((d) => `
    <button data-deck-load="${esc(d.id)}"><span class="grow cut">${esc(d.name)}</span><span class="note">${deckSize(d)} cards</span></button>`).join('');
  openSheet('deck', `
    ${sheetHead(`${editing ? 'Edit deck' : mode === 'landing' ? 'Import a deck' : 'Load a deck'}`)}
    ${decks.length ? `<h3>Tap a saved deck to load it</h3><div class="list">${savedRows}</div><h3>Or import a new one</h3>` : ''}
    <label class="field">Deck name
      <input id="deckName" class="input" maxlength="60" placeholder="Optional, e.g. Mono-red aggro" value="${esc(editing ? editing.name : '')}">
    </label>
    <p class="note">Paste a deck list, one card per line, like <code>4 Lightning Bolt</code>. Export from Moxfield, Archidekt, MTG Arena, MTGO and most other deckbuilders works ("Export → Text"). Lines under a <code>Sideboard</code> heading are skipped. Cards under a <code>Commander</code> heading start in your command zone. If the list doesn't say which card is the commander, you'll be asked.</p>
    <textarea id="deckText" class="input" aria-label="Deck list" spellcheck="false" placeholder="4 Lightning Bolt&#10;20 Mountain">${esc(saved)}</textarea>
    <div class="back-field">
      <div class="back-preview card-back-art"></div>
      <div class="stack">
        <h3>Card back</h3>
        <div class="actions">
          <label class="btn">Choose a picture<input type="file" accept="image/*" id="backFile" class="sr-only"></label>
          <button type="button" class="btn" id="backClear">Use the official back</button>
        </div>
        <p class="note" id="backMsg" role="status"></p>
      </div>
    </div>
    ${mode === 'game' ? '<label class="check"><input type="checkbox" id="deckSave" checked> Save to my decks</label>' : ''}
    <div class="actions">
      <button class="btn primary" id="deckLoad">${mode === 'landing' ? 'Save deck' : 'Load deck'}</button>
      <button class="btn" id="deckSample">Use sample deck</button>
    </div>
    <p id="deckStatus" class="note" role="status"></p>
    <p class="note">${mode === 'landing'
      ? 'Saved decks stay on this device, in this browser. Cards are matched on Scryfall once, when you save.'
      : 'Loading a deck replaces all of your current cards, wherever they are on the table, and shuffles them into your library.'} Deckbuilder links aren't supported yet; paste the exported list.</p>`,
  { mode, editId: editing ? editing.id : null });
  app.backDraft = editing ? editing.cardBack || '' : '';
  showBackDraft();
  $('#backFile').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    $('#backMsg').textContent = 'Preparing your picture…';
    try { app.backDraft = await shrinkCardBack(file); showBackDraft(); }
    catch { $('#backMsg').textContent = "That picture couldn't be used. Try a JPEG or PNG."; }
  };
  $('#backClear').onclick = () => { app.backDraft = ''; showBackDraft(); };
  $('#deckSample').onclick = () => { $('#deckText').value = SAMPLE_DECK; };
  $('#deckLoad').onclick = () => {
    const text = $('#deckText').value;
    // Only the name or card back changed: no need to look the cards up again.
    // (Unless it's a Commander deck saved before we could tell its commander.)
    const size = editing ? deckSize(editing) : 0;
    const noCmdr = editing && size >= 95 && size <= 102 && !editing.cards.some((c) => c.commander);
    if (editing && text === editing.text && !noCmdr) return finishImport(text, unpackCards(editing.cards), [], editing.colors);
    importDeck(text);
  };
  $('#sheet').querySelectorAll('[data-deck-load]').forEach((b) => { b.onclick = () => loadSavedDeck(b.dataset.deckLoad); });
}

// After the Scryfall lookup: save the deck and/or put it on the table, as the sheet asks.
function finishImport(text, cards, notFound, colors) {
  const status = $('#deckStatus');
  if (!cards.length) return (status.textContent = 'None of those cards were found on Scryfall.');
  const opts = sheetData || { mode: 'game' };
  const name = $('#deckName').value.trim() || guessDeckName(text, cards);
  const wantSave = opts.mode === 'landing' || ($('#deckSave') && $('#deckSave').checked);
  let deck = null;
  let saveErr = '';
  if (wantSave) {
    try { deck = saveDeck({ id: opts.editId, name, text, cards, colors, cardBack: app.backDraft }); } catch { saveErr = ' This device has no room left to save it.'; }
  }
  const missed = notFound.length ? ` Not found: ${notFound.join(', ')}` : '';
  if (opts.mode === 'landing') {
    if (deck) setPickedDeck(deck.id);
    renderLandingDecks();
    if (!deck) return (status.textContent = 'Could not save the deck.' + saveErr);
    if (missed) return (status.textContent = `Saved ${name} (${cards.length} cards).${missed}`);
    closeSheet();
    return;
  }
  if (deck) setPickedDeck(deck.id);
  if (deck && deck.art) bringDeck(deck);
  else send({ type: 'loadDeck', cards, cardBack: app.backDraft || null });
  if (missed || saveErr) {
    status.textContent = `Loaded ${cards.length} cards.${saveErr}${missed}`;
  } else {
    closeSheet();
    toast(`Loaded ${cards.length} cards${deck ? ', saved to your decks,' : ''} and shuffled. Tap your library to draw.`);
  }
}

// Parse common deck list formats into [{qty, name, set, num, commander}]
function parseDeck(text) {
  const out = [];
  let section = 'main';
  // Blank lines split a list into blocks. MTGO style exports (Moxfield's
  // included) set the commander apart that way, with no heading.
  let block = 0, gap = false, headings = false;
  for (let raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) {
      gap = true;
      // ManaBox: a blank line after the commander section starts the main deck.
      if (section === 'commander' && out.some((e) => e.commander)) section = 'main';
      continue;
    }
    // Section headings, written plain ("Sideboard"), with a colon ("SIDEBOARD:"),
    // as a comment ("// COMMANDER", "//Main") or with a count ("Commander (1)").
    const comment = /^(\/\/|#)/.test(line);
    const head = line.toLowerCase().replace(/^(\/\/|#)\s*/, '').replace(/\s*\(\d+\)$/, '').replace(/[:\s]+$/, '');
    const heading = (s) => { section = s; headings = true; };
    if (['sideboard', 'side', 'maybeboard', 'maybe', 'considering', 'tokens', 'attractions', 'stickers', 'planes', 'schemes'].includes(head)) { heading('side'); continue; }
    if (['commander', 'commanders', 'command zone'].includes(head)) { heading('commander'); continue; }
    if (['deck', 'main', 'mainboard', 'main deck', 'companion', 'companions'].includes(head)) { heading('main'); continue; }
    // MTG Arena puts the deck's name under "About" ("Name My deck").
    if (head === 'about') { heading('side'); continue; }
    if (comment) continue;
    // Category headings from copying a deck page, like "Creatures (30)".
    if (/^[a-z][a-z' -]*\(\d+\)$/i.test(line)) { heading('main'); continue; }
    if (/^sb:\s*/i.test(line)) continue; // MTGO style sideboard line
    if (section === 'side') continue;
    if (gap && out.length) block++;
    gap = false;
    const m = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    let qty = 1, rest = line;
    if (m) { qty = Math.min(99, parseInt(m[1], 10)); rest = m[2]; }
    let commander = section === 'commander';
    // Tags deckbuilders add after the name: *CMDR*, and the finish as *F* (foil)
    // or *E* (etched), or written out like (Foil) / [Etched Foil].
    let finish = '';
    rest = rest.replace(/\s*\*([A-Za-z]+)\*/g, (_, tag) => {
      const t = tag.toUpperCase();
      if (t === 'CMDR') commander = true;
      else if (t === 'F' || t === 'FOIL') finish = finish || 'foil';
      else if (t === 'E' || t === 'ETCHED') finish = 'etched';
      return '';
    });
    rest = rest.replace(/\s*[\[(]\s*(foil[\s-]*etched|etched(?:[\s-]*foil)?|foil)\s*[\])]/ig, (_, f) => {
      finish = /etched/i.test(f) ? 'etched' : finish || 'foil';
      return '';
    });
    // Archidekt style category tags: [Commander{top}], [Sideboard], [Maybeboard].
    // {noDeck} marks a category that isn't part of the deck.
    const cat = rest.match(/\s+\[([^\]]*)\]\s*$/);
    if (cat) {
      if (/\b(sideboard|maybeboard|considering)\b|\{nodeck\}/i.test(cat[1])) continue;
      if (/\bcommander\b/i.test(cat[1])) commander = true;
    }
    // Deckstats marks the commander with a comment: "# !Commander".
    if (/\s#\s*!?commander\b/i.test(rest)) commander = true;
    rest = rest.replace(/\s+#.*$/, '').replace(/\s+\[[^\]]*\]\s*$/, '');
    let set = null, num = null;
    // Deckstats puts the set before the name: "1 [M19] Sol Ring", "1 [2XM#213] ..."
    const pre = rest.match(/^\[([A-Za-z0-9]{2,6})(?:[#:]([A-Za-z0-9\-★]+))?\]\s+(.+)$/);
    if (pre) { set = pre[1].toLowerCase(); num = pre[2] || null; rest = pre[3]; }
    const sm = rest.match(/^(.*?)\s+\(([A-Za-z0-9]{2,6})\)\s*([A-Za-z0-9\-★]+)?\s*$/);
    if (sm && !pre) { rest = sm[1]; set = sm[2].toLowerCase(); num = sm[3] || null; }
    // Moxfield writes Rooms with one slash ("Dazzling Theater / Prop Room");
    // Scryfall names every two-part card with two.
    const name = rest.trim().replace(/\s+\/\s+/, ' // ');
    if (name) out.push({ qty, name, set, num, commander, finish, block });
  }
  // MTGO style lists (MTGO, MTGGoldfish, Deckbox) have no headings: the main
  // deck, a blank line, then up to 15 sideboard cards. A Commander deck's last
  // block is its commander instead, so keep one or two cards that make ~100.
  const blocks = [...new Set(out.map((e) => e.block))];
  if (!headings && blocks.length === 2) {
    const count = (b) => out.filter((e) => e.block === b).reduce((n, e) => n + e.qty, 0);
    const main = count(blocks[0]), side = count(blocks[1]);
    const lastCount = out.filter((e) => e.block === blocks[1]).length;
    const commanderBlock = lastCount <= 2 && main + side >= 95 && main + side <= 102;
    if (main >= 40 && side <= 15 && !commanderBlock) return out.filter((e) => e.block === blocks[0]);
  }
  return out;
}

// ---------- Finding the commander ----------
// Moxfield's text exports don't say which card is the commander: plain text
// lists it with the rest of the deck, and MTGO style puts it in its own block
// at the end. So for a list that looks like a Commander deck (about 100 cards,
// one of each apart from basics) with nothing marked, we work it out, or ask.
function canBeCommander(sc) {
  const type = sc.type_line || (sc.card_faces && sc.card_faces[0].type_line) || '';
  const text = [sc.oracle_text, ...(sc.card_faces || []).map((f) => f.oracle_text)].join('\n');
  return (/legendary/i.test(type) && /creature/i.test(type.split('//')[0]))
    || /\bbackground\b/i.test(type)
    || /can be your commander/i.test(text);
}
function looksLikeCommanderDeck(entries, resolved) {
  const total = entries.reduce((n, e) => n + e.qty, 0);
  if (total < 95 || total > 102) return false;
  // One of each, apart from basics and cards like Relentless Rats.
  return entries.every((e, i) => e.qty === 1 || BASICS.has(norm(e.name).replace(/^snow-covered /, ''))
    || /any number of cards named/i.test((resolved.get(i) || {}).oracle_text || ''));
}
// Returns entry indexes: {sure: [...]} when the list itself shows the commander,
// otherwise {ask: [...candidates]}, or null when it isn't a Commander deck.
function findCommanders(entries, resolved) {
  if (entries.some((e) => e.commander)) return null;
  if (!looksLikeCommanderDeck(entries, resolved)) return null;
  const idx = entries.map((e, i) => i).filter((i) => resolved.has(i));
  const cand = idx.filter((i) => canBeCommander(resolved.get(i)));
  if (!cand.length) return null;
  // A short block of 1 or 2 possible commanders set apart from the rest by a
  // blank line, at the start or the end of the list.
  const blocks = [...new Set(entries.map((e) => e.block))];
  if (blocks.length > 1) {
    for (const b of [blocks[blocks.length - 1], blocks[0]]) {
      const inBlock = entries.map((e, i) => i).filter((i) => entries[i].block === b);
      if (inBlock.length <= 2 && inBlock.every((i) => cand.includes(i))) return { sure: inBlock };
    }
  }
  return { ask: cand };
}

// Shows the possible commanders in the deck sheet and waits for the player.
// Resolves to the chosen entry indexes ([] for none).
function askCommander(entries, resolved, cand) {
  return new Promise((resolve) => {
    const status = $('#deckStatus');
    const box = document.createElement('div');
    box.className = 'box';
    box.innerHTML = `
      <p><b>Which card is your commander?</b> This list doesn't say. Pick one, or two for partners or a background.</p>
      <div class="cmdr-options">${cand.map((i, n) => `
        <label class="check"><input type="checkbox" value="${i}"${n === 0 ? ' checked' : ''}> ${esc(resolved.get(i).name)}</label>`).join('')}
      </div>
      <div class="actions">
        <button class="btn primary" data-cmdr="ok">Use as commander</button>
        <button class="btn" data-cmdr="none">No commander</button>
      </div>`;
    status.after(box);
    status.textContent = '';
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const boxes = [...box.querySelectorAll('input')];
    boxes.forEach((b) => { b.onchange = () => {
      const on = boxes.filter((x) => x.checked);
      if (on.length > 2) on.find((x) => x !== b).checked = false;
    }; });
    box.querySelector('[data-cmdr="ok"]').onclick = () => { box.remove(); resolve(boxes.filter((x) => x.checked).map((x) => +x.value)); };
    box.querySelector('[data-cmdr="none"]').onclick = () => { box.remove(); resolve([]); };
  });
}

function imagesOf(card) {
  if (card.image_uris) return { img: card.image_uris.normal, back: '' };
  if (card.card_faces && card.card_faces[0].image_uris) {
    return { img: card.card_faces[0].image_uris.normal, back: card.card_faces[1] && card.card_faces[1].image_uris ? card.card_faces[1].image_uris.normal : '' };
  }
  return { img: '', back: '' };
}

async function scryfallCollection(identifiers) {
  const res = await fetch('https://api.scryfall.com/cards/collection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ identifiers }),
  });
  if (!res.ok) throw new Error('Scryfall returned ' + res.status);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

// Every name a deckbuilder might use for this printing: the real name, each face,
// and alternate printed names such as Godzilla series names ("flavor names").
function namesOf(card) {
  const out = [card.name, card.flavor_name, card.printed_name];
  for (const f of card.card_faces || []) out.push(f.name, f.flavor_name, f.printed_name);
  return out.filter(Boolean).map(norm);
}
function cardMatches(card, wanted) {
  const w = norm(wanted);
  return namesOf(card).includes(w) || norm(card.name).startsWith(w.split(' // ')[0] + ' //');
}

// Last resort for one name: Scryfall search across all printings, keeping only
// a result whose real or alternate name matches exactly.
async function scryfallLookupOne(name) {
  const queries = [
    `!"${name.replace(/"/g, '')}" unique:prints include:extras`,
    `"${name.replace(/"/g, '')}" unique:prints include:extras`,
  ];
  for (const q of queries) {
    const res = await fetch('https://api.scryfall.com/cards/search?q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
    await sleep(120);
    if (res.status === 404) continue;
    if (!res.ok) throw new Error('Scryfall returned ' + res.status);
    const data = await res.json();
    const hit = (data.data || []).find((c) => cardMatches(c, name));
    if (hit) return hit;
  }
  const res = await fetch('https://api.scryfall.com/cards/named?fuzzy=' + encodeURIComponent(name), { headers: { Accept: 'application/json' } });
  await sleep(120);
  if (res.ok) {
    const c = await res.json();
    if (cardMatches(c, name)) return c;
  }
  return null;
}

async function importDeck(text) {
  const status = $('#deckStatus');
  const entries = parseDeck(text);
  if (!entries.length) return (status.textContent = 'No cards found in that list.');
  try { localStorage.setItem('ps:deck', text); } catch {}
  $('#deckLoad').disabled = true;
  status.textContent = 'Looking up cards on Scryfall…';
  const resolved = new Map(); // entry index -> scryfall card
  try {
    // Pass 1: exact printing when the list gives set + collector number, otherwise by name.
    // Scryfall accepts up to 75 identifiers per request.
    for (let i = 0; i < entries.length; i += 75) {
      const chunk = entries.slice(i, i + 75);
      const ids = chunk.map((e) => (e.set && e.num ? { set: e.set, collector_number: e.num } : { name: e.name.split(' // ')[0] }));
      const data = await scryfallCollection(ids);
      const found = data.data || [];
      chunk.forEach((e, j) => {
        const want = ids[j];
        const card = want.name
          ? found.find((c) => cardMatches(c, want.name) || cardMatches(c, e.name))
          : found.find((c) => c.set === want.set && String(c.collector_number).toLowerCase() === String(want.collector_number).toLowerCase());
        if (card) resolved.set(i + j, card);
      });
      if (i + 75 < entries.length) await sleep(550);
    }
    // Pass 2: anything still missing, by name (e.g. a set code Scryfall doesn't know).
    const missing = entries.map((e, i) => [e, i]).filter(([, i]) => !resolved.has(i));
    for (let i = 0; i < missing.length; i += 75) {
      const chunk = missing.slice(i, i + 75);
      await sleep(550);
      const data = await scryfallCollection(chunk.map(([e]) => ({ name: e.name.split(' // ')[0] })));
      for (const [e, idx] of chunk) {
        const card = (data.data || []).find((c) => cardMatches(c, e.name));
        if (card) resolved.set(idx, card);
      }
    }
    // Pass 3: alternate names (Godzilla series and similar) need a search, one by one.
    const still = entries.map((e, i) => [e, i]).filter(([, i]) => !resolved.has(i));
    for (const [n, [e, idx]] of still.entries()) {
      status.textContent = `Looking up alternate names… (${n + 1} of ${still.length})`;
      const card = await scryfallLookupOne(e.name);
      if (card) resolved.set(idx, card);
    }
  } catch (err) {
    $('#deckLoad').disabled = false;
    status.textContent = 'Could not reach Scryfall (' + err.message + '). Check your connection and try again.';
    return;
  }
  const found = findCommanders(entries, resolved);
  if (found) {
    const picks = found.sure || await askCommander(entries, resolved, found.ask);
    for (const i of picks) entries[i].commander = true;
  }
  const notFound = [];
  const cards = [];
  const colors = new Set();
  entries.forEach((e, i) => {
    const sc = resolved.get(i);
    if (!sc) return notFound.push(e.name);
    for (const c of sc.color_identity || []) colors.add(c);
    const im = imagesOf(sc);
    // Keep the name the player knows it by, with the real name alongside when they differ.
    const alt = norm(e.name) !== norm(sc.name) && !norm(sc.name).startsWith(norm(e.name) + ' //');
    const name = alt ? `${e.name} (${sc.name})` : sc.name;
    for (let k = 0; k < e.qty; k++) cards.push({ name, img: im.img, back: im.back, commander: e.commander, finish: e.finish });
  });
  $('#deckLoad').disabled = false;
  finishImport(text, cards, notFound, sortColors(colors));
}

// ---------- Custom card art ----------
// Any card in a saved deck can use your own picture instead of Scryfall's:
// pick one card at a time, or drop a pile of files and they're matched to the
// deck's cards by file name. Pictures are cropped to card shape, shrunk to a
// small JPEG and kept on this device (IndexedDB, which has far more room than
// the deck list). The deck only stores which picture goes with which card name,
// so the art stays put when the list is edited. When the deck comes to the
// table each picture is uploaded once, and every tablet shows it.
const artUrls = new Map(); // art id -> object URL for this page
let artDbOpen = null;
function artDb() {
  if (!artDbOpen) {
    artDbOpen = new Promise((ok, fail) => {
      const req = indexedDB.open('planar-bridge', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('art');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    artDbOpen.catch(() => { artDbOpen = null; });
  }
  return artDbOpen;
}
async function artStore(mode, fn) {
  const db = await artDb();
  return new Promise((ok, fail) => {
    const tx = db.transaction('art', mode);
    const req = fn(tx.objectStore('art'));
    tx.oncomplete = () => ok(req && req.result);
    tx.onerror = tx.onabort = () => fail(tx.error);
  });
}
const getArt = (id) => artStore('readonly', (st) => st.get(id)).catch(() => null);
const putArt = (id, blob) => artStore('readwrite', (st) => st.put(blob, id));
async function artObjectUrl(id) {
  if (artUrls.has(id)) return artUrls.get(id);
  const blob = await getArt(id);
  if (!blob) return '';
  const u = URL.createObjectURL(blob);
  artUrls.set(id, u);
  return u;
}
// Forget pictures no saved deck uses any more.
async function pruneArt() {
  const used = new Set(loadDecks().flatMap((d) => Object.values(d.art || {})));
  try {
    const keys = await artStore('readonly', (st) => st.getAllKeys());
    const gone = (keys || []).filter((k) => !used.has(k));
    if (gone.length) await artStore('readwrite', (st) => { for (const k of gone) st.delete(k); });
    for (const k of gone) { const u = artUrls.get(k); if (u) URL.revokeObjectURL(u); artUrls.delete(k); }
  } catch { /* storage unavailable: nothing to tidy */ }
}
async function shrinkCardArt(file) {
  const c = await cardCanvas(file);
  for (const q of [0.88, 0.8, 0.7, 0.6, 0.5]) {
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
    if (blob && blob.size < 160 * 1024) return blob;
  }
  throw new Error('too big');
}
const newArtId = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Art is keyed by the card's name, plus "//back" for a double-faced card's second face.
function artKey(name, second) { return norm(name) + (second ? ' //back' : ''); }
function artIdsFor(art, c) {
  const out = {};
  if (art[artKey(c.name)]) out.art = art[artKey(c.name)];
  if (c.back && art[artKey(c.name, true)]) out.artBack = art[artKey(c.name, true)];
  return out;
}
// Each side of each different card in a deck that can have its own picture.
function artSlots(deck) {
  const out = [];
  const seen = new Set();
  for (const c of deck.cards) {
    const faces = c.name.replace(/\s*\([^()]*\)$/, '').split(' // ');
    for (const second of c.back ? [false, true] : [false]) {
      const key = artKey(c.name, second);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, card: c, second, label: c.back ? faces[second ? 1 : 0] || c.name : c.name, img: second ? c.back : c.img });
    }
  }
  return out;
}

// File names are matched loosely: case, accents, punctuation, and spaces vs
// underscores vs hyphens don't matter. "lightning_bolt.png", "Lightning-Bolt (2).jpg",
// "4x Lightning Bolt [M10].jpeg" and "LightningBolt.webp" all find Lightning Bolt.
// For a double-faced card either face's name works, and "... back" / "... front"
// picks the side.
function looseName(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\u00e6/g, 'ae').replace(/\u0153/g, 'oe')
    .replace(/[’'`"]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function fileNameGuesses(fileName) {
  let base = String(fileName).replace(/\.[a-z0-9]{2,5}$/i, '');
  base = base.replace(/\s*[\[{][^\]}]*[\]}]/g, ' '); // [set] or {tags}
  let n = looseName(base.replace(/\s*\((?:\d+|copy)\)\s*$/i, ''));
  let side = null;
  const sm = n.match(/^(.*?)\s+(front|back|side a|side b|face 1|face 2|1st face|2nd face)$/);
  if (sm) { n = sm[1]; side = /back|side b|face 2|2nd/.test(sm[2]) ? 'back' : 'front'; }
  const out = [n];
  const noQty = n.replace(/^\d+\s*x?\s+/, '');
  out.push(noQty);
  // Trailing extras people add: "art", "proxy", "alt", "final", "v2", a copy number.
  out.push(noQty.replace(/(\s+(art|artwork|proxy|custom|alt|alter|altered|final|edit|copy|v\d+|\d+))+$/, ''));
  out.push(noQty.replace(/\s+\d+$/, '').replace(/^[a-z0-9]{2,5}\s+\d+\s+/, '')); // "mh2 123 name"
  return { names: [...new Set(out.filter(Boolean))], side };
}
function matchArtFile(fileName, slots) {
  const { names, side } = fileNameGuesses(fileName);
  // Every name a slot answers to: the face's name, the whole card's name,
  // and both halves of "Flavor name (Real name)".
  const index = [];
  for (const s of slots) {
    const whole = s.card.name;
    const real = (whole.match(/\(([^()]+)\)$/) || [])[1];
    const shown = whole.replace(/\s*\([^()]*\)$/, '');
    const names = new Set([s.label, shown, real].filter(Boolean));
    if (!s.second) { names.add(whole); for (const n of [shown, real]) if (n) names.add(n.split(' // ')[0]); }
    else for (const n of [shown, real]) if (n && n.includes(' // ')) names.add(n.split(' // ')[1]);
    for (const n of names) {
      const l = looseName(n);
      index.push({ slot: s, loose: l, tight: l.replace(/ /g, ''), front: !s.second });
    }
  }
  const pick = (hits) => {
    const cards = new Set(hits.map((h) => h.slot.card.name));
    if (cards.size !== 1) return null;
    const want = side === 'back' ? (h) => h.slot.second : side === 'front' ? (h) => !h.slot.second : (h) => h.front;
    return (hits.find(want) || hits.find((h) => h.front) || hits[0]).slot;
  };
  // A side named in the file ("... back") also finds the other face of the same card.
  const withSide = (hit) => {
    if (!hit || !side) return hit;
    const other = slots.find((s) => s.card.name === hit.card.name && s.second === (side === 'back'));
    return other || hit;
  };
  for (const n of names) {
    const exact = pick(index.filter((h) => h.loose === n));
    if (exact) return withSide(exact);
  }
  for (const n of names) {
    const t = n.replace(/ /g, '');
    const tight = pick(index.filter((h) => h.tight === t));
    if (tight) return withSide(tight);
  }
  // A short name, like a legend's first name ("Sephiroth"), if only one card starts with it.
  for (const n of names) {
    if (n.length < 4) continue;
    const pre = pick(index.filter((h) => h.loose.startsWith(n + ' ')));
    if (pre) return withSide(pre);
  }
  return null;
}

// Save one picture for one side of a card in a saved deck.
async function setDeckArt(deckId, key, file) {
  const blob = await shrinkCardArt(file);
  const id = newArtId();
  await putArt(id, blob);
  const decks = loadDecks();
  const d = decks.find((x) => x.id === deckId);
  if (!d) return;
  d.art = { ...(d.art || {}), [key]: id };
  storeDecks(decks);
}
function clearDeckArt(deckId, key) {
  const decks = loadDecks();
  const d = decks.find((x) => x.id === deckId);
  if (!d || !d.art) return;
  delete d.art[key];
  if (!Object.keys(d.art).length) delete d.art;
  storeDecks(decks);
  pruneArt();
}

// Bring a saved deck to the table: upload its custom art (skipping pictures the
// server already has), then load the deck. Anything that fails to upload just
// shows Scryfall's picture.
async function bringDeck(deck, doneMsg) {
  const cards = unpackCards(deck.cards, deck.art);
  const ids = [...new Set(cards.flatMap((c) => [c.art, c.artBack]).filter(Boolean))];
  if (ids.length && app.code && app.playerId) {
    const base = `/art/${encodeURIComponent(app.code)}/${encodeURIComponent(app.playerId)}/`;
    let done = 0, failed = 0;
    const show = () => toast(`Sending your card art to the table… ${done} of ${ids.length}`);
    show();
    const queue = [...ids];
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift();
        try {
          const head = await fetch(base + id, { method: 'HEAD' });
          if (!head.ok) {
            const blob = await getArt(id);
            if (!blob) throw new Error('missing');
            const res = await fetch(base + id, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
            if (!res.ok) throw new Error(String(res.status));
          }
        } catch { failed++; }
        done++;
        show();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (failed) doneMsg = `${failed} custom picture${failed === 1 ? '' : 's'} couldn't be sent, so ${failed === 1 ? 'that card shows' : 'those cards show'} the usual art. ` + (doneMsg || '');
  }
  send({ type: 'loadDeck', cards, cardBack: deck.cardBack || null });
  if (doneMsg) toast(doneMsg);
  else if (ids.length) toast('Card art sent');
}

// The card art sheet for one saved deck.
function openArtSheet(deckId, opts = {}) {
  const deck = deckById(deckId);
  if (!deck) return;
  openSheet('art', `
    ${sheetHead(`Card art for ${esc(deck.name)}`, 'Done')}
    <p class="note">Use your own pictures for any card in this deck. Everyone at the table sees them. Pictures are cropped to card shape, so a full card scan works best.</p>
    <label class="art-drop note" id="artDrop">
      <input type="file" accept="image/*" multiple id="artFiles" class="sr-only">
      <h3>Add many at once</h3><span>Drop pictures here or tap to choose. Each file is matched to a card by its name, like <code>Lightning Bolt.jpg</code>.</span>
    </label>
    <p class="note" id="artMsg" role="status"></p>
    <div id="artLeft"></div>
    <div class="stack">
      <input id="artFind" class="input" aria-label="Find a card" type="search" placeholder="Find a card" autocomplete="off" value="${esc(opts.find || '')}">
      <span class="note" id="artCount"></span>
    </div>
    <div class="card-grid" id="artGrid"></div>
    <input type="file" accept="image/*" id="artOne" hidden>`, { deckId, left: [] });
  renderArtGrid();
  const drop = $('#artDrop');
  $('#artFiles').onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; bulkArt(files); };
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    bulkArt([...e.dataTransfer.files].filter((f) => f.type.startsWith('image/')));
  });
  $('#artFind').oninput = () => renderArtGrid();
  // One card: tap it to choose its picture.
  let target = null;
  $('#artOne').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !target) return;
    const key = target;
    $('#artMsg').textContent = 'Preparing your picture…';
    try { await setDeckArt(deckId, key, file); $('#artMsg').textContent = ''; }
    catch { $('#artMsg').textContent = "That picture couldn't be used. Try a JPEG or PNG."; }
    renderArtGrid();
    renderLandingDecks();
    pruneArt(); // the picture it replaced
  };
  $('#artGrid').addEventListener('click', (e) => {
    const reset = e.target.closest('[data-art-reset]');
    if (reset) { clearDeckArt(deckId, reset.dataset.artReset); renderArtGrid(); renderLandingDecks(); return; }
    const pickBtn = e.target.closest('[data-art-pick]');
    if (!pickBtn) return;
    target = pickBtn.dataset.artPick;
    $('#artOne').click();
  });
  $('#artLeft').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-left]');
    if (!sel || !sel.value) return;
    const i = Number(sel.dataset.left);
    const file = sheetData.left[i];
    sel.disabled = true;
    try { await setDeckArt(deckId, sel.value, file); sheetData.left[i] = null; }
    catch { $('#artMsg').textContent = `${file.name} couldn't be used. Try a JPEG or PNG.`; sel.disabled = false; }
    renderArtLeft();
    renderArtGrid();
    renderLandingDecks();
  });
}
async function renderArtGrid() {
  if (sheetKind !== 'art') return;
  const deck = deckById(sheetData.deckId);
  if (!deck) return closeSheet();
  const art = deck.art || {};
  const slots = artSlots(deck);
  const find = looseName($('#artFind').value || '');
  const shown = find ? slots.filter((s) => looseName(s.card.name).includes(find)) : slots;
  const custom = slots.filter((s) => art[s.key]).length;
  $('#artCount').textContent = custom ? `${custom} of ${slots.length} with your art` : `${slots.length} cards`;
  const small = (u) => String(u || '').replace('/normal/', '/small/');
  $('#artGrid').innerHTML = shown.map((s) => `
    <figure class="art-slot${art[s.key] ? ' custom' : ''}">
      <button type="button" class="art-card" data-art-pick="${esc(s.key)}" aria-label="Choose a picture for ${esc(s.label)}${s.second ? ' (back face)' : ''}">
        ${s.img || art[s.key] ? `<img alt="" loading="lazy" draggable="false" ${art[s.key] ? `data-art="${esc(art[s.key])}"` : `src="${esc(small(s.img))}"`}>` : `<span class="art-blank">${esc(s.label)}</span>`}
        ${s.card.back ? `<span class="art-face">${s.second ? 'Back' : 'Front'}</span>` : ''}
      </button>
      <figcaption><span class="cut" title="${esc(s.label)}">${esc(s.label)}</span>${art[s.key] ? `<button type="button" class="link-btn" data-art-reset="${esc(s.key)}" aria-label="Reset ${esc(s.label)}">Reset</button>` : ''}</figcaption>
    </figure>`).join('') || '<p class="muted">No cards match.</p>';
  for (const im of $('#artGrid').querySelectorAll('img[data-art]')) {
    const u = await artObjectUrl(im.dataset.art);
    if (u && im.isConnected) im.src = u;
  }
}
// Files that didn't match a card, each with a menu to pick its card by hand.
function renderArtLeft() {
  const box = $('#artLeft');
  if (!box || sheetKind !== 'art') return;
  const deck = deckById(sheetData.deckId);
  const left = sheetData.left.map((f, i) => [f, i]).filter(([f]) => f);
  if (!left.length || !deck) { box.innerHTML = ''; return; }
  const opts = artSlots(deck).map((s) => `<option value="${esc(s.key)}">${esc(s.label)}${s.card.back ? (s.second ? ' (back)' : ' (front)') : ''}</option>`).join('');
  box.innerHTML = `<div class="box">
    <p>${left.length === 1 ? "This picture didn't" : "These pictures didn't"} match a card name. Pick the card for each:</p>
    ${left.map(([f, i]) => `<label class="art-left-row"><span class="cut">${esc(f.name)}</span>
      <select class="input" data-left="${i}"><option value="">Choose a card…</option>${opts}</select></label>`).join('')}
  </div>`;
}
async function bulkArt(files) {
  if (!files.length || sheetKind !== 'art') return;
  const deckId = sheetData.deckId;
  const deck = deckById(deckId);
  const slots = artSlots(deck);
  const msg = $('#artMsg');
  const left = [];
  const bad = [];
  let matched = 0;
  for (const [n, f] of files.entries()) {
    msg.textContent = `Preparing ${n + 1} of ${files.length}…`;
    const slot = matchArtFile(f.name, slots);
    if (!slot) { left.push(f); continue; }
    try { await setDeckArt(deckId, slot.key, f); matched++; } catch { bad.push(f.name); }
  }
  if (sheetKind !== 'art' || sheetData.deckId !== deckId) return;
  sheetData.left = sheetData.left.filter(Boolean).concat(left);
  msg.textContent = [
    matched ? `Matched ${matched} of ${files.length} picture${files.length === 1 ? '' : 's'} to cards.` : files.length ? 'None of those file names matched a card.' : '',
    bad.length ? `Couldn't use: ${bad.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  renderArtLeft();
  renderArtGrid();
  renderLandingDecks();
  pruneArt(); // pictures that were replaced
}

// ---------- Top bar ----------
$('#game').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  if (a === 'draw') send({ type: 'draw', n: 1 });
  if (a === 'untap') send({ type: 'untapAll' });
  if (a === 'log') openLog();
  if (a === 'more') openMoreMenu();
  if (a === 'table') setTableView(!app.tableView);
});

$('#inviteBtn').onclick = async () => {
  const url = `${location.origin}/s/${app.code}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Join my Planar Bridge table', url });
    else { await navigator.clipboard.writeText(url); toast('Invite link copied'); }
  } catch { toast(`Share this link: ${url}`); }
};

function openMoreMenu() {
  const m = me();
  openSheet('more', `
    ${sheetHead(`Table ${esc(app.code)}`)}
    <div class="list">
      <button data-m="invite"><span class="grow">Share invite link</span><span class="note">${app.s.players.length} of 4 seated</span></button>
      <button data-m="seating">Seating</button>
    </div>
    <div class="list">
      <button data-m="deck">Load a deck</button>
      <button data-m="shuffle">Shuffle library</button>
      <button data-m="new">Start a new game</button>
      ${commanderOn() ? '<button data-m="cmdr">Commander damage</button>' : ''}
    </div>
    <div class="list">
      <button data-m="playmat">Playmat</button>
      <button data-m="rename">Change my name</button>
      <button data-m="fullscreen">${document.fullscreenElement || document.webkitFullscreenElement ? 'Exit full screen' : 'Full screen'}</button>
      <button data-m="solid" aria-pressed="${document.documentElement.classList.contains('solid')}"><span class="grow">Reduce transparency</span><span class="note">${document.documentElement.classList.contains('solid') ? 'On' : 'Off'}</span></button>
    </div>
    <div class="list"><button class="danger" data-m="leave">Leave table</button></div>
    <div id="moreExtra"></div>
    <details>
      <summary>How to play here ${ICON.down}</summary>
      <ul class="note">
        <li>Tap a card on the battlefield to tap or untap it. Hold it, or right-click, to see everything it can do.</li>
        <li>Drag a card onto a player's board at the top to put it there, or flick it toward where they sit. Set who sits where under Seating.</li>
        <li>Tap a player's board to open it. Tap Table to see all four, and drag cards between them.</li>
        <li>Tap your library to draw. Drag it to put the top card somewhere.</li>
        <li>Anyone can change anyone's life total: open their board and use − and +.</li>
        <li>In Commander games, tap a life total to track commander damage.</li>
        <li>A card framed in a player's colour belongs to that player.</li>
      </ul>
    </details>`);
  $('#sheet').querySelectorAll('[data-m]').forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.m;
      const extra = $('#moreExtra');
      if (a === 'deck') return openDeckSheet();
      if (a === 'invite') { closeSheet(); return $('#inviteBtn').click(); }
      if (a === 'seating') return openSeatingSheet();
      if (a === 'cmdr') return openCommanderSheet();
      if (a === 'playmat') return openPlaymatSheet();
      if (a === 'solid') {
        const on = document.documentElement.classList.toggle('solid');
        try { if (on) localStorage.setItem('ps:solid', '1'); else localStorage.removeItem('ps:solid'); } catch {}
        b.setAttribute('aria-pressed', String(on));
        $('.note', b).textContent = on ? 'On' : 'Off';
      }
      if (a === 'fullscreen') { toggleFullscreen(); return closeSheet(); }
      if (a === 'shuffle') { send({ type: 'shuffle' }); closeSheet(); }
      if (a === 'new') {
        extra.innerHTML = `<div class="box"><p>This puts every card you own back into your library, shuffles, and sets your life to ${app.s.startingLife}.</p><button class="btn primary" id="cNew">Start new game</button></div>`;
        extra.scrollIntoView({ block: 'nearest' });
        $('#cNew').focus();
        $('#cNew').onclick = () => { send({ type: 'newGame' }); closeSheet(); };
      }
      if (a === 'rename') {
        extra.innerHTML = `<div class="box"><label class="field">Your name<input id="rn" class="input" maxlength="24" value="${esc(m.name)}"></label><button class="btn primary" id="rnOk">Save name</button></div>`;
        extra.scrollIntoView({ block: 'nearest' });
        $('#rn').focus();
        $('#rnOk').onclick = () => { send({ type: 'rename', name: $('#rn').value }); rememberName($('#rn').value); closeSheet(); };
      }
      if (a === 'leave') {
        extra.innerHTML = `<div class="box"><p>Leaving removes your cards from the table and frees your seat.</p><button class="btn danger" id="cLeave">Leave table</button></div>`;
        extra.scrollIntoView({ block: 'nearest' });
        $('#cLeave').focus();
        $('#cLeave').onclick = () => send({ type: 'leave' });
      }
    };
  });
}

boot();

// ---------- Reliable taps on touch screens ----------
// Some tablets drop the "click" that should follow a tap, especially right
// after a drag. For touch input we fire the click ourselves on pointerup and
// swallow the browser's own click if it arrives too.
(() => {
  const TAPPABLE = 'button, .seat, .pile:not(.mine)';
  let down = null;
  let synth = false;
  let swallowUntil = 0;
  let synthAt = 0;
  let lastDown = { target: null, t: 0 };
  document.addEventListener('pointerdown', (e) => {
    lastDown = { target: e.target, t: performance.now() };
    if (e.pointerType === 'mouse') return;
    const el = e.target.closest(TAPPABLE);
    if (!el || e.target.closest('.card[data-card-id]')) return (down = null);
    down = { el, target: e.target, x: e.clientX, y: e.clientY, id: e.pointerId };
  }, true);
  document.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d || e.pointerId !== d.id || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
    if (!d.el.isConnected || d.el.disabled) return;
    swallowUntil = Date.now() + 700;
    synthAt = performance.now();
    synth = true;
    try { d.target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })); } finally { synth = false; }
  }, true);
  document.addEventListener('pointercancel', () => { down = null; }, true);
  document.addEventListener('click', (e) => {
    if (synth || Date.now() >= swallowUntil || e.pointerType === 'mouse') return;
    // A new press since our synthetic click means this is a genuine new click.
    const t = lastDown.target;
    if (lastDown.t > synthAt && t && (t === e.target || t.contains(e.target) || e.target.contains(t))) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
})();


// ---------- Full screen, hand drawer, my life ----------
function toggleFullscreen() {
  const d = document;
  const el = d.documentElement;
  try {
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else if (el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => fullscreenHelp());
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else fullscreenHelp();
  } catch { fullscreenHelp(); }
}
function fullscreenHelp() {
  toast('For full screen on iPad: Share → Add to Home Screen, then open Planar Bridge from the home screen.');
}

$('#handTab').addEventListener('click', () => {
  const tucked = $('#game').classList.toggle('hand-hidden');
  $('#handTab').setAttribute('aria-expanded', String(!tucked));
  layoutHand();
});
document.querySelectorAll('[data-mylife]').forEach((b) => {
  b.addEventListener('click', () => send({ type: 'life', playerId: app.s.you, delta: Number(b.dataset.mylife) }));
});

// ---------- Custom playmat ----------
// The picture is shrunk to a JPEG on this device, kept here for next time,
// and shared with the table so everyone sees it on your board.
const MAT_KEY = 'ps:playmat';
function savedPlaymat() { try { return localStorage.getItem(MAT_KEY) || ''; } catch { return ''; } }
function storePlaymat(data) {
  try { if (data) localStorage.setItem(MAT_KEY, data); else localStorage.removeItem(MAT_KEY); return true; } catch { return false; }
}
function bringSavedPlaymat() {
  const m = me();
  if (!m || app.matChecked) return;
  app.matChecked = true;
  const data = savedPlaymat();
  if (data && !m.mat) send({ type: 'playmat', data });
}
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });
    let side = 1600;
    for (let tries = 0; tries < 8; tries++) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.82, 0.7, 0.6]) {
        const data = c.toDataURL('image/jpeg', q);
        if (data.length < 300 * 1024) return data; // about 220 KB once decoded
      }
      side = Math.round(side * 0.8);
    }
    throw new Error('too big');
  } finally { URL.revokeObjectURL(url); }
}
// ---------- Custom card backs ----------
// Each saved deck can have its own card back. The picture is cropped to card
// shape and shrunk to a small JPEG on this device, saved with the deck, and
// sent to the table when the deck is loaded so everyone sees it.
// A picture cropped to fill a card (63:88), at Scryfall's card size.
async function cardCanvas(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });
    const W = 488, H = 680; // Scryfall's card size, 63:88
    const k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const sw = W / k, sh = H / k;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#000'; // transparent PNGs get a black border colour, not JPEG white
    g.fillRect(0, 0, W, H);
    g.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, W, H);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
async function shrinkCardBack(file) {
  const c = await cardCanvas(file);
  for (const q of [0.85, 0.75, 0.65, 0.5, 0.4]) {
    const data = c.toDataURL('image/jpeg', q);
    if (data.length < 150 * 1024) return data; // about 110 KB once decoded
  }
  throw new Error('too big');
}
function showBackDraft() {
  const prev = $('.back-preview');
  if (!prev) return;
  if (app.backDraft) prev.style.setProperty('--card-back', `url("${app.backDraft}")`);
  else prev.style.removeProperty('--card-back');
  $('#backClear').hidden = !app.backDraft;
  $('#backMsg').textContent = app.backDraft
    ? "This deck's cards show this back to everyone at the table. It's cropped to card shape."
    : 'Using the official Magic card back. Choose a picture to give this deck its own.';
}
// Points an element's --card-back at the custom back of the deck this player loaded.
function backUrl(p) { return `/back/${encodeURIComponent(app.code)}/${encodeURIComponent(p.id)}?v=${p.cardBack}`; }
function setBackArt(el, p) {
  if (p && p.cardBack) el.style.setProperty('--card-back', `url("${backUrl(p)}")`);
  else el.style.removeProperty('--card-back');
}

function openPlaymatSheet() {
  const m = me();
  openSheet('playmat', `
    ${sheetHead(`Your playmat`)}
    <p class="note">Use any picture as your playmat. It's saved on this device for next time, and everyone at the table sees it on your mat.</p>
    <div class="mat-preview" style="${m.mat ? `--mat-img:url('${matUrl(m)}')` : ''}"><span>${m.mat ? '' : 'Plain mat'}</span></div>
    <div class="actions">
      <label class="btn primary">Choose a picture<input type="file" accept="image/*" id="matFile" class="sr-only"></label>
      ${m.mat ? '<button class="btn" id="matClear">Use the plain mat</button>' : ''}
    </div>
    <p class="note" id="matMsg" role="status">A wide picture works best (playmats are about 2:1). It's cropped to fill the mat.</p>`);
  $('#matFile').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    $('#matMsg').textContent = 'Preparing your picture…';
    try {
      const data = await shrinkImage(file);
      send({ type: 'playmat', data });
      const kept = storePlaymat(data);
      closeSheet();
      toast(kept ? 'Playmat set' : 'Playmat set for this session (this device is out of space to keep it)');
    } catch { $('#matMsg').textContent = "That picture couldn't be used. Try a JPEG or PNG."; }
  };
  const clear = $('#matClear');
  if (clear) clear.onclick = () => { send({ type: 'playmat', data: null }); storePlaymat(''); closeSheet(); };
}

// ---------- Commander damage ----------
// On for games that start at 40 life, or once someone brings a commander.
// Brawl (30 life) has commanders but no commander damage.
const CMDR_OUT = 21;
function commanderOn() {
  const { startingLife, players } = app.s;
  return startingLife !== 30 && (startingLife === 40 || players.some((p) => p.hasCommander));
}
// Rules count each commander on its own, so the highest single total matters.
const worstCommander = (p) => Math.max(0, ...Object.values(p.cmdr));
const cmdrNote = (p) => (commanderOn() && worstCommander(p) ? `<span class="cmdr">${ICON.command}${worstCommander(p)}</span>` : '');
function lifeButton(el, p) {
  const on = commanderOn();
  const whose = p.id === app.s.you ? 'Your' : `${p.name}'s`;
  el.disabled = !on;
  el.setAttribute('aria-label', `${whose} life: ${p.life}${on ? `. Commander damage: ${worstCommander(p)}. Open` : ''}`);
}
$('#myLife').onclick = () => openCommanderSheet();

function openCommanderSheet(id = app.s.you) {
  openSheet('cmdr', '', { to: id });
  renderCommanderSheet();
}
function renderCommanderSheet() {
  if (!playerById(sheetData.to)) sheetData.to = app.s.you;
  const to = playerById(sheetData.to);
  const players = [me(), ...[1, 2, 3].map(playerAtRel).filter(Boolean)];
  // Everyone else's commanders, plus their own once someone else has taken it
  const taken = (p) => app.s.players.some((q) => q !== p && q.zones.battlefield.some((c) => c.commander && c.owner === p.id));
  const sources = players.filter((p) => p !== to || taken(p) || Object.keys(p.cmdr).some((k) => k.startsWith(p.id)));
  const rows = sources.flatMap((p) => (p.commanders.length ? p.commanders : ['Commander']).map((name, slot) => {
    const n = to.cmdr[`${p.id}:${slot}`] || 0;
    const owner = p.id === app.s.you ? 'You' : p.name;
    const btn = (d, label) => `<button class="btn round" data-delta="${d}" data-from="${p.id}" data-slot="${slot}" aria-label="${label} damage from ${esc(name)}, ${esc(owner)}"${d < 0 && !n ? ' aria-disabled="true"' : ''}>${d < 0 ? ICON.minus : ICON.plus}</button>`;
    return `<div class="cmdr-row" style="--seat:${p.color}"><span class="token dot"></span>
      <span class="grow"><b>${esc(name)}</b><span class="note">${n >= CMDR_OUT ? `<b class="danger">${CMDR_OUT} or more: out</b>` : esc(owner)}</span></span>
      ${btn(-1, 'Remove')}<b class="n" role="status">${n}</b>${btn(1, 'Add')}</div>`;
  }));
  const refocus = keepSheetFocus();
  const sheet = $('#sheet');
  sheet.innerHTML = `
    ${sheetHead('Commander damage')}
    ${players.length > 1 ? `<h3>Damage to</h3>
    <div class="segments who" role="group" aria-label="Damage to">${players.map((p) => `<button data-to="${p.id}" aria-pressed="${p === to}" style="--seat:${p.color}"><span class="token dot"></span><span class="cut">${p.id === app.s.you ? 'You' : esc(p.name)}</span></button>`).join('')}</div>` : ''}
    ${rows.length ? `<h3>From</h3><div class="list">${rows.join('')}</div>
    <p class="note">Each point also comes off life (${to.id === app.s.you ? 'you are' : esc(to.name) + ' is'} at ${to.life}). A player is out at ${CMDR_OUT} from one commander.</p>` : '<p class="muted">Nobody else has joined yet.</p>'}`;
  refocus();
  sheet.querySelectorAll('[data-to]').forEach((b) => { b.onclick = () => { sheetData.to = b.dataset.to; b.focus(); renderCommanderSheet(); }; });
  sheet.querySelectorAll('[data-delta]').forEach((b) => {
    b.onclick = () => send({ type: 'commanderDamage', playerId: to.id, from: b.dataset.from, slot: Number(b.dataset.slot), delta: Number(b.dataset.delta) });
  });
}

// ---------- Seating ----------
function openSeatingSheet() {
  openSheet('seating', '');
  renderSeatingSheet();
}
function renderSeatingSheet() {
  const m = me();
  const others = app.s.players.filter((p) => p !== m);
  const refocus = keepSheetFocus();
  $('#sheet').innerHTML = `
    ${sheetHead(`Seating`, 'Done')}
    <p class="note">Say where everyone sits, as seen from your seat. Flicking a card in that direction sends it to them. Changes apply to every tablet.</p>
    ${others.length ? others.map((p) => `
      <div class="stack" style="--seat:${p.color};gap:var(--s-1)">
        <div class="row"><span class="token dot"></span><h3>${esc(p.name)}</h3></div>
        <div class="segments" role="group" aria-label="${esc(p.name)}">${[1, 2, 3].map((rel) => `<button aria-pressed="${relOf(p, m) === rel}" data-seat="${p.id}" data-rel="${rel}">${{ 1: 'Left', 2: 'Across', 3: 'Right' }[rel]}</button>`).join('')}</div>
      </div>`).join('') : '<p class="muted">Nobody else has joined yet.</p>'}`;
  refocus();
  $('#sheet').querySelectorAll('[data-seat]').forEach((b) => {
    b.onclick = () => send({ type: 'seat', playerId: b.dataset.seat, pos: (m.pos + Number(b.dataset.rel)) % 4 });
  });
}
