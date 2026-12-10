// Every sheet used at the table: card actions, library, piles, life and
// commander damage, the main menu, seating, playmat, decks and the log.

import { app, me, playerById, others, findCard, relOf, ZONE_NAME, picUrl } from './state.js';
import { act, moveCard } from './game.js';
import { openSheet, closeSheet, sheetKind, refreshSheet } from './sheet.js';
import { backOf } from './cards.js';

import { send, on } from './net.js';
import { setTableView } from './views.js';
import { bringDeck, sendPlaymat } from './upload.js';
import { decks, deckSize, savedPlaymat, savePlaymat } from './store.js';
import { shrinkPlaymat, blobToDataUrl, pickFiles } from './images.js';
import { openDeckEditor, deckStackHtml } from './decks.js';
import { $, esc, toast } from './util.js';

const imgOf = (c) => (c.art ? picUrl(c.owner, 'art', c.art) : c.img);

// A big, readable picture of a card at the top of its menu.
function bigCard(c) {
  if (!c.name) return `<div class="sheet-card back" style="--card-back:url('${backOf(c.owner)}')"></div>`;
  const second = c.artBack ? picUrl(c.owner, 'art', c.artBack) : c.back;
  return `<div class="sheet-card${c.finish ? ' foil-' + c.finish : ''}">
    <img src="${esc(imgOf(c))}" alt="${esc(c.name)}">${second ? `<img src="${esc(second)}" alt="${esc(c.name)} (other side)">` : ''}</div>`;
}

function button(label, attrs = '', cls = '') {
  return `<button class="btn ${cls}" ${attrs}>${label}</button>`;
}

// Two taps for anything that can't be undone.
function confirmTap(btn, run, ask = 'Tap again to confirm') {
  if (btn.dataset.armed) return run();
  btn.dataset.armed = '1';
  const was = btn.textContent;
  btn.textContent = ask;
  btn.classList.add('danger');
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = was; btn.classList.remove('danger'); } }, 3000);
}

// ---------- One card ----------
export function openCardMenu(cardId) {
  openSheet('card', (sheet) => {
    const hit = findCard(cardId);
    if (!hit) return closeSheet();
    const { card: c, zone, player: holder } = hit;
    const owner = c.owner;
    const mine = holder.id === app.s.you;
    const rows = [];
    if (zone === 'battlefield') {
      rows.push(`<div class="row">
        ${button(c.tapped ? 'Untap' : 'Tap', 'data-do="tap"', 'primary')}
        ${c.back && !c.faceDown ? button('Transform', 'data-do="transform"') : ''}
        ${button(c.faceDown ? 'Turn face up' : 'Turn face down', 'data-do="faceDown"')}
        ${button('Token copy', 'data-do="copy"')}
      </div>
      <div class="row counters"><span class="lbl">Counters</span>${button('−', 'data-do="counter" data-n="-1"', 'round')}<b>${c.counters || 0}</b>${button('+', 'data-do="counter" data-n="1"', 'round')}</div>`);
    }
    const dest = [];
    if (zone !== 'hand') dest.push(['hand', 'Hand', owner]);
    if (zone !== 'battlefield') dest.push(['battlefield', 'Battlefield', mine || zone !== 'hand' ? holder.id : app.s.you]);
    if (zone === 'hand') dest.push(['battlefield-down', 'Battlefield face down', holder.id]);
    if (zone !== 'graveyard') dest.push(['graveyard', 'Graveyard', owner]);
    if (zone !== 'exile') dest.push(['exile', 'Exile', owner]);
    dest.push(['library', 'Top of library', owner], ['library-bottom', 'Bottom of library', owner]);
    if (c.commander && zone !== 'command') dest.push(['command', 'Command zone', owner]);
    rows.push(`<h4>Move to</h4><div class="row wrap">${dest.map(([z, label, to]) => button(label, `data-move="${z}" data-to="${to}"`)).join('')}</div>`);
    const givers = others().filter(() => zone !== 'command');
    if (givers.length) {
      rows.push(`<h4>Give to</h4><div class="row wrap">${givers.map((p) => button(`<span class="dot" style="--seat:${p.color}"></span>${esc(p.name)}`, `data-give="${p.id}"`)).join('')}</div>`);
    }
    sheet.innerHTML = `${button('Done', 'data-close', 'small sheet-close')}
      <div class="card-sheet">${bigCard(c)}
        <div class="card-actions"><h3>${c.name ? esc(c.name) : 'Face-down card'}</h3>
          <p class="note">${ZONE_NAME[zone]}${holder.id !== owner ? ` · in front of ${esc(holder.name)}` : ''}${!mine || owner !== app.s.you ? ` · ${esc(playerById(owner)?.name || '')}'s card` : ''}</p>
          ${rows.join('')}</div></div>`;
    sheet.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.do === 'tap') { act({ type: 'tap', cardId }, () => { c.tapped = !c.tapped; }); return closeSheet(); }
      if (b.dataset.do === 'counter') return act({ type: 'counter', cardId, delta: Number(b.dataset.n) }, () => { c.counters = (c.counters || 0) + Number(b.dataset.n); });
      if (b.dataset.do) { send({ type: b.dataset.do, cardId }); return closeSheet(); }
      if (b.dataset.move) {
        const z = b.dataset.move;
        if (z === 'library-bottom') moveCard(cardId, b.dataset.to, 'library', { bottom: true });
        else if (z === 'battlefield-down') moveCard(cardId, b.dataset.to, 'battlefield', { faceDown: true });
        else moveCard(cardId, b.dataset.to, z);
        return closeSheet();
      }
      if (b.dataset.give) { moveCard(cardId, b.dataset.give, 'battlefield'); closeSheet(); }
    };
  });
}

// ---------- Library ----------
export function openLibraryMenu() {
  openSheet('libmenu', (sheet) => {
    const n = me().counts.library;
    sheet.innerHTML = `${button('Done', 'data-close', 'small sheet-close')}
      <h3>Library <span class="muted">${n} card${n === 1 ? '' : 's'}</span></h3>
      <div class="grid-buttons">
        ${button('Draw 1', 'data-l="draw1"', 'primary')}
        ${button('Draw 7', 'data-l="draw7"')}
        ${button('Search', 'data-l="search"')}
        ${button('Shuffle', 'data-l="shuffle"')}
        ${button('Mill 1', 'data-l="mill"')}
        ${button('Exile top card', 'data-l="exile"')}
        ${button('Shuffle hand in, draw 7', 'data-l="mulligan"')}
      </div>`;
    sheet.onclick = (e) => {
      const b = e.target.closest('[data-l]');
      if (!b) return;
      const k = b.dataset.l;
      if (k === 'search') return openSearch();
      if (k === 'mulligan') return confirmTap(b, () => { send({ type: 'mulligan' }); closeSheet(); });
      send(k === 'draw1' ? { type: 'draw', n: 1 } : k === 'draw7' ? { type: 'draw', n: 7 } : k === 'mill' ? { type: 'mill' } : k === 'exile' ? { type: 'mill', toZone: 'exile' } : { type: 'shuffle' });
      closeSheet();
    };
  });
}

// Looking through your library: only you get the list.
let library = [];
on('library', (msg) => {
  library = msg.cards || [];
  if (sheetKind() === 'search') refreshSheet();
});
export function openSearch() {
  library = null;
  send({ type: 'search' });
  let picked = null;
  openSheet('search', (sheet) => {
    if (!library) { sheet.innerHTML = `${button('Close', 'data-close', 'small sheet-close')}<h3>Library</h3><p class="muted">Fanning out your library…</p>`; return; }
    const known = new Set(library.map((c) => c.id));
    if (picked && !known.has(picked)) picked = null;
    sheet.innerHTML = `${button('Close', 'data-close', 'small sheet-close')}
      <h3>Your library <span class="muted">${library.length} cards, top first</span></h3>
      <p class="note">Only you can see these. Tap a card to take it out.</p>
      <div class="card-grid">${library.map((c, i) => `<button class="grid-card${picked === c.id ? ' picked' : ''}" data-pick="${c.id}" title="${esc(c.name)}"><img src="${esc(imgOf(c))}" alt="${esc(c.name)}" loading="lazy"><span>${i + 1}</span></button>`).join('')}</div>
      ${picked ? `<div class="pick-bar">${[['hand', 'Hand'], ['battlefield', 'Battlefield'], ['graveyard', 'Graveyard'], ['exile', 'Exile'], ['top', 'Top'], ['bottom', 'Bottom']].map(([z, l]) => button(l, `data-to="${z}"`, z === 'hand' ? 'primary' : '')).join('')}</div>` : ''}
      <div class="row end">${button('Shuffle and close', 'data-shuffle', 'primary')}</div>`;
    sheet.onclick = (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) { picked = picked === pick.dataset.pick ? null : pick.dataset.pick; refreshSheet(); return; }
      const to = e.target.closest('[data-to]');
      if (to && picked) {
        const z = to.dataset.to;
        const opts = z === 'bottom' ? { bottom: true } : z === 'top' ? { index: 0 } : {};
        send({ type: 'move', cardId: picked, toPlayer: app.s.you, toZone: z === 'top' || z === 'bottom' ? 'library' : z, ...opts });
        library = library.filter((c) => c.id !== picked);
        picked = null;
        send({ type: 'search', quiet: true });
        refreshSheet();
        return;
      }
      if (e.target.closest('[data-shuffle]')) { send({ type: 'shuffle' }); closeSheet(); }
    };
  }, { wide: true });
}

// ---------- Graveyard, exile, command zone ----------
export function openPileSheet(playerId, zone) {
  openSheet('pile', (sheet) => {
    const p = playerById(playerId);
    if (!p) return closeSheet();
    const list = p.zones[zone].slice().reverse();
    sheet.innerHTML = `${button('Close', 'data-close', 'small sheet-close')}
      <h3>${p.id === app.s.you ? 'Your' : esc(p.name) + "'s"} ${ZONE_NAME[zone].toLowerCase()} <span class="muted">${list.length}</span></h3>
      ${list.length ? `<p class="note">Top first. Tap a card for what you can do with it.</p>
      <div class="card-grid">${list.map((c) => `<button class="grid-card" data-card="${c.id}" title="${esc(c.name || '')}">${c.name ? `<img src="${esc(imgOf(c))}" alt="${esc(c.name)}" loading="lazy">` : `<i class="back" style="--card-back:url('${backOf(c.owner)}')"></i>`}</button>`).join('')}</div>` : '<p class="muted">Nothing here.</p>'}`;
    sheet.onclick = (e) => {
      const b = e.target.closest('[data-card]');
      if (b) openCardMenu(b.dataset.card);
    };
  }, { wide: true });
}

// ---------- Life and commander damage ----------
export function openLifeSheet(playerId = app.s.you) {
  openSheet('life', (sheet) => {
    const p = playerById(playerId);
    if (!p) return closeSheet();
    const commanders = app.s.players.flatMap((o) => (o.id === p.id ? [] : o.commanders.map((c) => ({ ...c, owner: o }))));
    sheet.innerHTML = `${button('Done', 'data-close', 'small sheet-close')}
      <h3><span class="dot" style="--seat:${p.color}"></span>${p.id === app.s.you ? 'Your life' : esc(p.name) + "'s life"}</h3>
      <div class="life-big">
        ${button('−5', 'data-d="-5"', 'round')}${button('−1', 'data-d="-1"', 'round')}
        <span class="life-num${p.life <= 5 ? ' low' : ''}">${p.life}</span>
        ${button('+1', 'data-d="1"', 'round')}${button('+5', 'data-d="5"', 'round')}
      </div>
      <div class="row center"><label class="inline">Set to <input id="lifeSet" type="number" inputmode="numeric" value="${p.life}"></label>${button('Set', 'data-set')}</div>
      ${commanders.length ? `<h4>Commander damage taken</h4>
        <p class="note">Adding commander damage takes the same amount off life. 21 from one commander is lethal.</p>
        ${commanders.map((c) => {
          const n = p.cmdDamage[c.id] || 0;
          return `<div class="cmd-row${n >= 21 ? ' lethal' : ''}" style="--seat:${c.owner.color}">
            <span class="dot"></span><span class="who">${esc(c.name)}<small>${esc(c.owner.name)}</small></span>
            ${button('−', `data-cmd="${c.id}" data-n="-1"`, 'round')}<b>${n}</b>${button('+', `data-cmd="${c.id}" data-n="1"`, 'round')}</div>`;
        }).join('')}` : ''}`;
    sheet.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.d) act({ type: 'life', playerId, delta: Number(b.dataset.d) }, () => { p.life += Number(b.dataset.d); });
      if (b.dataset.set !== undefined) {
        const v = parseInt($('#lifeSet').value, 10);
        if (Number.isFinite(v)) act({ type: 'life', playerId, set: v }, () => { p.life = v; });
      }
      if (b.dataset.cmd) {
        const n = Number(b.dataset.n);
        const was = p.cmdDamage[b.dataset.cmd] || 0;
        if (was + n < 0) return;
        act({ type: 'cmdDamage', playerId, commanderId: b.dataset.cmd, delta: n }, () => { p.cmdDamage[b.dataset.cmd] = was + n; p.life -= n; });
      }
    };
  });
}

// ---------- Main menu ----------
export function openMainMenu() {
  openSheet('menu', (sheet) => {
    const mine = me();
    sheet.innerHTML = `${button('Done', 'data-close', 'small sheet-close')}
      <h3>Table ${esc(app.s.code)}</h3>
      <div class="menu-groups">
        <div class="menu-group"><h4>Your cards</h4>
          ${button(mine.counts.library + mine.counts.hand + mine.counts.battlefield ? 'Change deck' : 'Bring a deck', 'data-m="decks"', 'primary')}
          ${button('Untap everything', 'data-m="untap"')}
          ${button('Search library', 'data-m="search"')}
          ${button('Shuffle library', 'data-m="shuffle"')}
          ${button('Start over', 'data-m="reset"')}
        </div>
        <div class="menu-group"><h4>Table</h4>
          ${button('Roll a d20', 'data-m="d20"')}
          ${button('Roll a d6', 'data-m="d6"')}
          ${button('Flip a coin', 'data-m="coin"')}
          ${button('See the whole table', 'data-m="table"')}
          ${button('Game log', 'data-m="log"')}
        </div>
        <div class="menu-group"><h4>Setup</h4>
          ${button('Invite players', 'data-m="invite"')}
          ${button('Seating', 'data-m="seating"')}
          ${button('Playmat', 'data-m="playmat"')}
          ${button('Your name', 'data-m="name"')}
          ${document.fullscreenEnabled ? button(document.fullscreenElement ? 'Leave full screen' : 'Full screen', 'data-m="full"') : ''}
          ${button('Leave the table', 'data-m="leave"')}
        </div>
      </div>`;
    sheet.onclick = (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const m = b.dataset.m;
      const simple = { untap: { type: 'untapAll' }, shuffle: { type: 'shuffle' }, d20: { type: 'roll', sides: 20 }, d6: { type: 'roll', sides: 6 }, coin: { type: 'roll', sides: 2 } };
      if (simple[m]) { send(simple[m]); return closeSheet(); }
      if (m === 'decks') return openDeckChooser();
      if (m === 'search') return openSearch();
      if (m === 'reset') return confirmTap(b, () => { send({ type: 'reset' }); closeSheet(); }, 'All your cards go back and shuffle. Sure?');
      if (m === 'table') { closeSheet(); return setTableView(true); }
      if (m === 'log') { closeSheet(); return toggleLog(true); }
      if (m === 'invite') { closeSheet(); return invite(); }
      if (m === 'seating') return openSeating();
      if (m === 'playmat') return openPlaymat();
      if (m === 'name') return openRename();
      if (m === 'full') { closeSheet(); return toggleFullscreen(); }
      if (m === 'leave') return confirmTap(b, () => { send({ type: 'leave' }); closeSheet(); }, 'Your cards leave with you. Sure?');
    };
  });
}

export function toggleLog(open) {
  const panel = $('#logPanel');
  panel.hidden = open === undefined ? !panel.hidden : !open;
}

export async function invite() {
  const url = `${location.origin}/s/${app.s.code}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: 'Planar Bridge', text: `Join my table: ${app.s.code}`, url }); return; } catch { /* fall back to copying */ }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(`Invite link copied: ${url}`);
  } catch {
    toast(`Invite link: ${url}`, 6000);
  }
}

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => toast('Full screen is not available here. On iPad, use Share → Add to Home Screen.'));
}

// ---------- Seating ----------
function openSeating() {
  openSheet('seating', (sheet) => {
    const m = me();
    const list = others();
    const seat = (rel) => list.find((p) => relOf(p) === rel);
    sheet.innerHTML = `${button('Done', 'data-close', 'small sheet-close')}
      <h3>Seating</h3>
      <p class="note">Where everyone sits around the table, seen from your seat. Each edge of your screen faces the player on that side, and a card flicked toward an edge goes to them. Changes apply on every tablet.</p>
      <div class="seat-map">
        ${[2, 1, 3].map((rel) => {
          const p = seat(rel);
          return `<div class="seat s${rel}" style="${p ? `--seat:${p.color}` : ''}"><small>${{ 1: 'On your left', 2: 'Across', 3: 'On your right' }[rel]}</small><b>${p ? esc(p.name) : 'Empty'}</b></div>`;
        }).join('')}
        <div class="seat s0" style="--seat:${m.color}"><small>You</small><b>${esc(m.name)}</b></div>
        <div class="seat-table"></div>
      </div>
      ${list.length ? list.map((p) => `<div class="move-row"><span class="dot" style="--seat:${p.color}"></span><b>${esc(p.name)}</b>
        <div class="chips">${[1, 2, 3].map((rel) => `<button class="chip${relOf(p) === rel ? ' on' : ''}" data-p="${p.id}" data-rel="${rel}">${{ 1: 'Left', 2: 'Across', 3: 'Right' }[rel]}</button>`).join('')}</div></div>`).join('') : '<p class="muted">Nobody else has sat down yet.</p>'}`;
    sheet.onclick = (e) => {
      const b = e.target.closest('[data-p]');
      if (b) send({ type: 'seat', playerId: b.dataset.p, pos: (m.pos + Number(b.dataset.rel)) % 4 });
    };
  });
}

// ---------- Playmat ----------
function openPlaymat() {
  openSheet('playmat', (sheet) => {
    const has = !!savedPlaymat();
    sheet.innerHTML = `${button('Done', 'data-close', 'small sheet-close')}
      <h3>Playmat</h3>
      <p class="note">Use any picture as your playmat. Everyone at the table sees it, and this device remembers it for next time.</p>
      <div class="mat-preview" style="--seat:${me().color}${has ? `;background-image:url('${savedPlaymat()}')` : ''}"></div>
      <div class="row">${button('Choose a picture', 'data-pm="pick"', 'primary')}${has ? button('Plain cloth', 'data-pm="clear"') : ''}</div>
      <p class="note" id="pmMsg"></p>`;
    sheet.onclick = async (e) => {
      const b = e.target.closest('[data-pm]');
      if (!b) return;
      if (b.dataset.pm === 'clear') {
        savePlaymat('');
        await sendPlaymat('');
        return refreshSheet();
      }
      const [file] = await pickFiles();
      if (!file) return;
      $('#pmMsg').textContent = 'Getting the picture ready…';
      try {
        const data = await blobToDataUrl(await shrinkPlaymat(file));
        if (!savePlaymat(data)) toast("This device is out of room, so it won't remember the playmat next time.");
        if (!(await sendPlaymat(data))) throw new Error('The table didn’t take the picture. Try a smaller one.');
        refreshSheet();
      } catch (err) {
        const msg = $('#pmMsg');
        if (msg) msg.textContent = err.message;
      }
    };
  }, { live: false });
}

function openRename() {
  openSheet('name', (sheet) => {
    sheet.innerHTML = `${button('Cancel', 'data-close', 'small sheet-close')}
      <h3>Your name</h3>
      <div class="row"><input id="renameInput" maxlength="24" value="${esc(me().name)}">${button('Save', 'data-save', 'primary')}</div>`;
    sheet.onclick = (e) => {
      if (!e.target.closest('[data-save]')) return;
      const n = $('#renameInput').value.trim();
      if (n) { send({ type: 'rename', name: n }); localStorage.setItem('ps:name', n); }
      closeSheet();
    };
  }, { live: false });
}

// ---------- Decks, at the table ----------
export function openDeckChooser() {
  openSheet('decks', (sheet) => {
    const list = decks();
    const mine = me();
    const onTable = mine.counts.library + mine.counts.hand + mine.counts.battlefield + mine.counts.graveyard + mine.counts.exile + mine.counts.command > 0;
    sheet.innerHTML = `${button('Close', 'data-close', 'small sheet-close')}
      <h3>Bring a deck</h3>
      <p class="note">${onTable ? 'Your cards now on the table leave when the new deck comes in. ' : ''}Decks are saved on this device.</p>
      <div class="deck-shelf in-sheet">${list.map((d) => `<button class="deck-pick" data-deck="${d.id}">${deckStackHtml(d)}<span class="deck-name">${esc(d.name)}</span><small>${deckSize(d)} cards</small></button>`).join('')}
        <button class="deck-pick new" data-new>${'<div class="deck-stack new-stack"><span>+</span></div>'}<span class="deck-name">New deck</span><small>Paste a list</small></button></div>`;
    sheet.onclick = (e) => {
      const b = e.target.closest('[data-deck]');
      if (b) {
        const deck = list.find((d) => d.id === b.dataset.deck);
        if (!deck) return;
        if (onTable) return confirmTap(b.querySelector('small'), () => { closeSheet(); bringDeck(deck); }, 'Tap again to swap');
        closeSheet();
        return bringDeck(deck);
      }
      if (e.target.closest('[data-new]')) openDeckEditor({ onSaved: (deck) => bringDeck(deck) });
    };
  }, { wide: true });
}

