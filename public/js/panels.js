// Sheets that slide up over the table: a pile spread out, your library,
// everyone's life and commander damage, and the table menu.

import { el, $, plural, toast, faceUrl, cardBackUrl, cardImage } from './util.js';
import { act, table, me, seatOf } from './model.js';
import { on, send } from './net.js';
import { inspect, closeLift } from './inspect.js';
import { LETHAL_COMMANDER_DAMAGE } from '../shared/rules.js';
import { rotate, matCentre, placeAngle } from './world.js';
import { decks, chosenDeckId, chooseDeck, deckSize, myPlaymat, setMyPlaymat } from './device.js';
import { bringDeck, sendPlaymat, playmatPicture, choosePictures, asDataUrl } from './pictures.js';

let current = null; // { box, refresh }
export function closeSheet() {
  if (!current) return;
  const { box } = current;
  current = null;
  box.classList.remove('open');
  setTimeout(() => box.remove(), 240);
}
export function sheet(title, build, { wide = false, kind = '' } = {}) {
  closeLift();
  if (current) { current.box.remove(); current = null; }
  const body = el('div.sheet-body');
  const box = el(`div.sheet-wrap${kind ? '.' + kind : ''}`, { onclick: (e) => { if (e.target === box) closeSheet(); } },
    el(`div.sheet${wide ? '.wide' : ''}`, {},
      el('header', {}, el('h2', {}, title), el('button.close', { type: 'button', 'aria-label': 'Close', onclick: closeSheet }, '×')),
      body));
  $('#overlay').append(box);
  const refresh = () => { const keep = body.scrollTop; body.replaceChildren(...[build()].flat().filter(Boolean)); body.scrollTop = keep; };
  refresh();
  current = { box, refresh, kind };
  requestAnimationFrame(() => box.classList.add('open'));
  return current;
}
// Live sheets redraw when the table changes.
export function refreshSheet() { if (current?.kind === 'live') current.refresh(); }

// ---------- Piles ----------
const ZONE_NAME = { graveyard: 'Graveyard', exile: 'Exile', command: 'Command zone' };
export function openPile(seatId, zone) {
  const title = () => {
    const s = seatOf(seatId);
    return s?.id === table().you ? `Your ${ZONE_NAME[zone].toLowerCase()}` : `${s?.name}'s ${ZONE_NAME[zone].toLowerCase()}`;
  };
  sheet(title(), () => {
    const s = seatOf(seatId);
    const list = [...(s?.[zone] || [])].reverse();
    if (!list.length) return el('p.quiet', {}, 'Nothing here.');
    return el('div.spread', {}, list.map((c) => spreadCard(c, () => { closeSheet(); inspect(c.id); })));
  }, { wide: true, kind: 'live' });
}
function spreadCard(c, onclick) {
  return el('button.spread-card', { type: 'button', onclick, title: c.name },
    cardImage(c.name ? faceUrl(c) : cardBackUrl(seatOf(c.owner)), c.name), el('span.card-name', {}, c.name || ''));
}

// ---------- Your library ----------
let searching = false;
export function searchLibrary() {
  searching = true;
  send({ type: 'search' });
  sheet('Your library', () => el('p.quiet', {}, 'Fanning it out…'), { wide: true });
}
on('library', (msg) => {
  if (!searching) return;
  let filter = '';
  const s = sheet('Your library', () => {
    const list = msg.cards.filter((c) => !filter || c.name.toLowerCase().includes(filter));
    return [
      el('div.row', {},
        el('input.search', { type: 'search', placeholder: 'Find a card', value: filter, oninput: (e) => { filter = e.target.value.toLowerCase(); s.refresh(); setTimeout(() => $('.sheet input.search')?.focus(), 0); } }),
        el('button.pill', { type: 'button', onclick: () => { act({ type: 'shuffle' }); searching = false; closeSheet(); } }, 'Shuffle and close')),
      el('p.quiet', {}, `${plural(msg.cards.length, 'card')}, top first.`),
      el('div.spread', {}, list.map((c) => spreadCard(c, () => { searching = false; closeSheet(); inspect(c.id, { fromLibrary: c }); }))),
    ];
  }, { wide: true });
});

// ---------- Life and commander damage ----------
export function lifeSheet(focusId) {
  sheet('Life', () => {
    const t = table();
    const seats = [...t.seats].sort((a, b) => (a.id === focusId ? -1 : b.id === focusId ? 1 : a.place - b.place));
    return seats.map((s) => {
      const hits = t.seats.filter((o) => o.id !== s.id).flatMap((o) => o.commanders.map((c) => ({ c, o })));
      return el('section.life-row', { style: { '--seat': s.color } },
        el('div.life-head', {},
          el('i.dot'), el('b', {}, s.id === t.you ? `${s.name} (you)` : s.name),
          el('div.stepper', {},
            el('button', { type: 'button', onclick: () => act({ type: 'life', player: s.id, by: -5 }) }, '−5'),
            el('button', { type: 'button', onclick: () => act({ type: 'life', player: s.id, by: -1 }) }, '−'),
            el('output', {}, s.life),
            el('button', { type: 'button', onclick: () => act({ type: 'life', player: s.id, by: 1 }) }, '+'),
            el('button', { type: 'button', onclick: () => act({ type: 'life', player: s.id, by: 5 }) }, '+5'))),
        hits.length ? el('div.cmd-list', {}, el('small', {}, 'Commander damage taken'), hits.map(({ c, o }) => {
          const n = s.commanderDamage[c.id] || 0;
          return el(`div.cmd${n >= LETHAL_COMMANDER_DAMAGE ? '.lethal' : ''}`, { style: { '--from': o.color } },
            el('span', {}, c.name), el('small', {}, o.name),
            el('div.stepper.small', {},
              el('button', { type: 'button', onclick: () => act({ type: 'commanderDamage', player: s.id, commander: c.id, by: -1 }) }, '−'),
              el('output', {}, n),
              el('button', { type: 'button', onclick: () => act({ type: 'commanderDamage', player: s.id, commander: c.id, by: 1 }) }, '+')));
        })) : null);
    });
  }, { kind: 'live' });
}

// ---------- The table menu ----------
export function menuSheet() {
  sheet('Table', () => {
    const t = table();
    const link = `${location.origin}/s/${t.code}`;
    return [
      el('div.code-card', {},
        el('small', {}, 'Table code'), el('b.code', {}, t.code),
        el('button.pill', { type: 'button', onclick: async () => {
          try {
            if (navigator.share) await navigator.share({ title: 'Planar Bridge', text: `Join my table: ${t.code}`, url: link });
            else { await navigator.clipboard.writeText(link); toast('Link copied.'); }
          } catch { /* closed */ }
        } }, 'Invite')),
      el('div.menu-grid', {},
        el('button.tile', { type: 'button', onclick: () => { closeSheet(); act({ type: 'untapAll' }); } }, el('b', {}, 'Untap all'), el('small', {}, 'Your permanents')),
        el('button.tile', { type: 'button', onclick: () => { closeSheet(); act({ type: 'roll', sides: 20 }); } }, el('b', {}, 'Roll a d20')),
        el('button.tile', { type: 'button', onclick: () => { closeSheet(); act({ type: 'roll', sides: 6 }); } }, el('b', {}, 'Roll a d6')),
        el('button.tile', { type: 'button', onclick: () => { closeSheet(); act({ type: 'roll', sides: 2 }); } }, el('b', {}, 'Flip a coin')),
        el('button.tile', { type: 'button', onclick: seatingSheet }, el('b', {}, 'Seating'), el('small', {}, 'Who sits where')),
        el('button.tile', { type: 'button', onclick: deckSheet }, el('b', {}, 'Change deck'), el('small', {}, me().count.library + me().count.hand ? 'Swap or reload' : 'Bring a deck')),
        el('button.tile', { type: 'button', onclick: playmatSheet }, el('b', {}, 'Playmat'), el('small', {}, 'Your own picture')),
        el('button.tile', { type: 'button', onclick: logSheet }, el('b', {}, 'What happened'), el('small', {}, 'Table log')),
        el('button.tile', { type: 'button', onclick: renameSheet }, el('b', {}, 'Your name'), el('small', {}, me().name)),
        el('button.tile.warn', { type: 'button', onclick: () => confirmSheet('Start over?', 'All your cards go back into your library, it gets shuffled, and your life resets.', 'Start over', () => act({ type: 'startOver' })) }, el('b', {}, 'Start over'), el('small', {}, 'Reset your side')),
        el('button.tile.warn', { type: 'button', onclick: () => confirmSheet('Leave the table?', 'Your cards leave with you. You can sit back down with the code.', 'Leave', () => import('./main.js').then((m) => m.leaveTable())) }, el('b', {}, 'Leave table'))),
    ];
  });
}

function confirmSheet(title, text, yes, run) {
  sheet(title, () => [el('p', {}, text), el('div.row.end', {},
    el('button.pill.ghost', { type: 'button', onclick: closeSheet }, 'Cancel'),
    el('button.pill.danger', { type: 'button', onclick: () => { closeSheet(); run(); } }, yes))]);
}

function seatingSheet() {
  let picked = null;
  const s = sheet('Seating', () => {
    const t = table();
    const at = (place) => t.seats.find((x) => x.place === place);
    const mine = me().place;
    // Drawn from where you sit: your side of the table at the bottom.
    const spot = (place) => {
      const p = rotate(matCentre(place), -placeAngle(mine));
      return `${p.y > 0 ? 'near' : 'far'}-${p.x < 0 ? 'left' : 'right'}`;
    };
    return [
      el('p.quiet', {}, picked ? 'Now tap where they should sit.' : 'Tap a player, then the seat to move them to. The first two players sit across from each other.'),
      el('div.seat-map', {}, el('div.seat-table'), [0, 1, 2, 3].map((place) => {
        const who = at(place);
        return el(`button.seat-spot.${spot(place)}${picked && who?.id === picked ? '.picked' : ''}`, { type: 'button', style: { '--seat': who?.color || '#555' }, onclick: () => {
          if (!picked) { if (who) picked = who.id; } else { act({ type: 'seat', player: picked, place }); picked = null; }
          s.refresh();
        } }, who ? (who.id === table().you ? `${who.name} (you)` : who.name) : 'Empty');
      })),
    ];
  }, { kind: 'live' });
}

function deckSheet() {
  sheet('Change deck', () => {
    const list = decks();
    const pick = chosenDeckId();
    return [
      el('p.quiet', {}, 'Bringing a deck takes your current cards off the table and shuffles the new library.'),
      list.length ? el('div.deck-list', {}, list.map((d) => el(`button.deck-row${d.id === pick ? '.picked' : ''}`, { type: 'button', onclick: async () => {
        chooseDeck(d.id);
        closeSheet();
        toast(`Shuffling up ${d.name}…`);
        const failed = await bringDeck(d, (m) => toast(m));
        if (failed) toast(`${plural(failed, 'custom picture')} couldn't be sent; those cards show their usual art.`);
      } }, el('b', {}, d.name), el('small', {}, plural(deckSize(d), 'card'))))) : el('p', {}, 'No saved decks on this device yet.'),
      el('button.pill', { type: 'button', onclick: () => import('./decks.js').then((m) => m.importSheet({ after: () => deckSheet() })) }, 'Add a deck'),
    ];
  });
}

function playmatSheet() {
  sheet('Your playmat', () => [
    el('p.quiet', {}, 'Pick a picture for your mat. Everyone at the table sees it. It stays on this device for next time.'),
    el('div.row', {},
      el('button.pill', { type: 'button', onclick: async () => {
        const [file] = await choosePictures(false);
        if (!file) return;
        try {
          const url = await asDataUrl(await playmatPicture(file));
          setMyPlaymat(url);
          if (!(await sendPlaymat(url))) toast("The table didn't take the picture. Try a smaller one.");
          closeSheet();
        } catch (e) { toast(e.message); }
      } }, 'Choose a picture'),
      myPlaymat() ? el('button.pill.ghost', { type: 'button', onclick: async () => { setMyPlaymat(''); await sendPlaymat(''); closeSheet(); } }, 'Use plain felt') : null),
  ]);
}

function logSheet() {
  sheet('What happened', () => {
    const lines = [...table().log].reverse();
    return lines.length ? el('ol.log', {}, lines.map((l) => el('li', {}, el('time', {}, new Date(l.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })), l.text))) : el('p.quiet', {}, 'Nothing yet.');
  }, { kind: 'live' });
}

function renameSheet() {
  sheet('Your name', () => {
    const input = el('input', { value: me().name, maxlength: 24, autocomplete: 'nickname' });
    const go = () => { const n = input.value.trim(); if (n) { act({ type: 'rename', name: n }); import('./device.js').then((d) => d.setMyName(n)); } closeSheet(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    setTimeout(() => input.focus(), 50);
    return [input, el('div.row.end', {}, el('button.pill', { type: 'button', onclick: go }, 'Save'))];
  });
}

export const sheetOpen = () => !!current;
