// A table of up to four players. It keeps every card, who is holding it and
// in which zone, life totals and a short log, and decides what each player
// is allowed to see.

import crypto from 'node:crypto';
import { MAX_SEATS, ZONES, SEAT_COLORS, STARTING_LIFE, clamp, relativeSeat, mayEnter, landingSpot, settleInZone } from '../public/shared/rules.js';

const uid = () => crypto.randomBytes(6).toString('base64url');
const rand = () => crypto.randomInt(1_000_000) / 1_000_000;
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
// Card pictures only come from Scryfall's picture servers.
const scryfallPicture = (u) => (/^https:\/\/(cards|c1|c2)\.scryfall\.io\/[\w./-]+(\?\d+)?$/.test(String(u || '')) ? String(u) : '');

export function shuffleInPlace(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export class Table {
  constructor(code, life) {
    this.code = code;
    this.life = STARTING_LIFE.includes(life) ? life : 20;
    this.seats = []; // players, in the order they sat down
    this.cards = new Map();
    this.log = [];
    this.roll = null; // the last dice roll or coin flip
    this.lastUsed = Date.now();
  }

  seat(id) {
    return this.seats.find((s) => s.id === id) || null;
  }

  note(text, extra = {}) {
    this.log.push({ at: Date.now(), text, ...extra });
    if (this.log.length > 80) this.log.shift();
  }

  // ---------- Sitting down and leaving ----------
  // Returns the player, or a reason they can't sit.
  sitDown(name, id, key) {
    if (id) {
      const back = this.seat(id);
      if (back && back.key === key) { back.online = true; return back; }
      if (back) return 'That seat is taken.';
    }
    if (this.seats.length >= MAX_SEATS) return 'This table is full.';
    const colors = new Set(this.seats.map((s) => s.color));
    const places = new Set(this.seats.map((s) => s.place));
    const color = [0, 1, 2, 3].find((c) => !colors.has(c));
    const p = {
      id: crypto.randomUUID(),
      key: crypto.randomBytes(18).toString('base64url'),
      name: cleanText(name, 24) || `Player ${color + 1}`,
      color,
      place: [0, 2, 1, 3].find((n) => !places.has(n)), // second player sits across
      life: this.life,
      commanderDamage: {},
      piles: Object.fromEntries(ZONES.map((z) => [z, []])),
      shuffles: 0,
      online: true,
      pictures: { mat: 0, back: 0 },
    };
    this.seats.push(p);
    this.note(`${p.name} sat down.`);
    return p;
  }

  standUp(p) {
    this.removeCardsOwnedBy(p.id);
    // Borrowed cards in front of them go home to their owners' graveyards.
    for (const zone of ZONES) {
      for (const id of [...p.piles[zone]]) {
        const c = this.cards.get(id);
        if (c) this.put(c, c.owner, 'graveyard');
      }
    }
    this.seats = this.seats.filter((s) => s !== p);
    this.forgetMissingCommanders();
    this.note(`${p.name} left.`);
  }

  // ---------- Moving cards ----------
  take(c) {
    const pile = this.seat(c.holder)?.piles[c.zone];
    const i = pile ? pile.indexOf(c.id) : -1;
    if (i >= 0) pile.splice(i, 1);
  }

  // Puts a card in a zone (library index 0 is the top). Returns false if not allowed.
  put(c, toId, zone, { spot, index, bottom, faceDown } = {}) {
    const to = this.seat(toId);
    if (!to || !mayEnter(c, zone, toId)) return false;
    this.take(c);
    if (c.token && zone !== 'battlefield') { this.cards.delete(c.id); return true; }
    const from = c.zone;
    c.holder = toId;
    c.zone = zone;
    settleInZone(c, zone, from, zone === 'battlefield' ? spot || { x: 0.15 + rand() * 0.5, y: 0.25 + rand() * 0.5 } : null);
    if (zone === 'battlefield' && faceDown !== undefined) c.faceDown = !!faceDown;
    const pile = to.piles[zone];
    if (zone === 'library') pile.splice(bottom ? pile.length : clamp(index ?? 0, 0, pile.length), 0, c.id);
    else if (zone !== 'battlefield' && Number.isInteger(index)) pile.splice(clamp(index, 0, pile.length), 0, c.id);
    else pile.push(c.id);
    return true;
  }

  removeCardsOwnedBy(ownerId) {
    for (const c of [...this.cards.values()]) {
      if (c.owner !== ownerId) continue;
      this.take(c);
      this.cards.delete(c.id);
    }
  }

  forgetMissingCommanders() {
    for (const s of this.seats) for (const id of Object.keys(s.commanderDamage)) if (!this.cards.has(id)) delete s.commanderDamage[id];
  }

  shuffleLibrary(p) {
    shuffleInPlace(p.piles.library);
    p.shuffles++;
  }

  sendCommandersHome(p) {
    for (const c of this.cards.values()) if (c.owner === p.id && c.commander) this.put(c, p.id, 'command');
  }

  bringDeck(p, list, uploadedArt) {
    this.removeCardsOwnedBy(p.id);
    const cards = Array.isArray(list) ? list.slice(0, 300) : [];
    const art = (id) => (typeof id === 'string' && uploadedArt?.has(id) ? id : '');
    for (const src of cards) {
      const c = {
        id: uid(),
        owner: p.id,
        holder: p.id,
        zone: 'library',
        name: cleanText(src.name, 140) || 'Card',
        img: scryfallPicture(src.img),
        back: scryfallPicture(src.back),
        finish: ['foil', 'etched'].includes(src.finish) ? src.finish : '',
        commander: !!src.commander,
        art: art(src.art),
        artBack: art(src.artBack),
        x: 0, y: 0, tapped: false, faceDown: false, transformed: false, counters: 0,
      };
      this.cards.set(c.id, c);
      p.piles.library.push(c.id);
    }
    this.shuffleLibrary(p);
    this.sendCommandersHome(p);
    p.life = this.life;
    p.commanderDamage = {};
    this.forgetMissingCommanders();
    this.note(`${p.name} brought a ${cards.length}-card deck and shuffled it.`);
  }

  // ---------- What one player sees ----------
  viewFor(viewerId) {
    const now = Date.now();
    const show = (c) => {
      if (c.zone === 'library') return false;
      if (c.zone === 'hand' || c.faceDown) return c.holder === viewerId;
      return true;
    };
    const card = (id) => {
      const c = this.cards.get(id);
      const v = { id: c.id, owner: c.owner };
      if (c.commander) v.commander = true;
      if (c.token) v.token = true;
      if (c.zone === 'battlefield') Object.assign(v, { x: c.x, y: c.y, tapped: c.tapped, faceDown: c.faceDown, counters: c.counters });
      if (c.handedFrom && now - c.handedAt < 5000) Object.assign(v, { from: c.handedFrom, at: c.handedAt });
      if (show(c)) {
        Object.assign(v, { name: c.name, img: c.img, back: c.back, transformed: c.transformed });
        if (c.finish) v.finish = c.finish;
        if (c.art) v.art = c.art;
        if (c.artBack) v.artBack = c.artBack;
      }
      return v;
    };
    return {
      code: this.code,
      life: this.life,
      you: viewerId,
      roll: this.roll,
      log: this.log.slice(-40).map(({ at, text }) => ({ at, text })),
      seats: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        color: SEAT_COLORS[s.color],
        place: s.place,
        life: s.life,
        commanderDamage: s.commanderDamage,
        shuffles: s.shuffles,
        online: s.online,
        mat: s.pictures.mat,
        cardBack: s.pictures.back,
        commanders: [...this.cards.values()].filter((c) => c.owner === s.id && c.commander).map((c) => ({ id: c.id, name: c.name })),
        count: Object.fromEntries(ZONES.map((z) => [z, s.piles[z].length])),
        hand: s.piles.hand.map(card),
        battlefield: s.piles.battlefield.map(card),
        graveyard: s.piles.graveyard.map(card),
        exile: s.piles.exile.map(card),
        command: s.piles.command.map(card),
      })),
    };
  }

  libraryFor(p) {
    return p.piles.library.map((id) => {
      const c = this.cards.get(id);
      const v = { id: c.id, owner: c.owner, name: c.name, img: c.img, back: c.back };
      if (c.finish) v.finish = c.finish;
      if (c.art) v.art = c.art;
      if (c.artBack) v.artBack = c.artBack;
      return v;
    });
  }

  // ---------- Actions ----------
  // Returns { changed, reply }; reply goes to the acting player only.
  act(me, a) {
    this.lastUsed = Date.now();
    const id = a.card === 'TOP_OF_LIBRARY' ? me.piles.library[0] : a.card;
    const c = typeof id === 'string' ? this.cards.get(id) : null;
    const inPlay = c?.zone === 'battlefield';
    const yes = { changed: true };

    switch (a.type) {
      case 'move': {
        const to = this.seat(a.to);
        if (!c || !to) return {};
        const from = { holder: c.holder, zone: c.zone };
        const fromSeat = this.seat(from.holder);
        let spot = Number.isFinite(a.x) && Number.isFinite(a.y) ? { x: a.x, y: a.y } : null;
        if (!spot && a.zone === 'battlefield' && from.holder !== to.id && fromSeat) {
          spot = landingSpot(relativeSeat(to.place, fromSeat.place), rand() - 0.5);
        }
        if (!this.put(c, to.id, a.zone, { spot, index: a.index, bottom: a.bottom, faceDown: a.faceDown })) return {};
        if (from.holder !== to.id) { c.handedFrom = from.holder; c.handedAt = Date.now(); } else c.handedFrom = null;
        if (from.holder !== to.id || from.zone !== a.zone) {
          const secret = (from.zone === 'library' || from.zone === 'hand') && (a.zone === 'library' || a.zone === 'hand' || c.faceDown);
          const what = secret ? 'a card' : c.name;
          const whence = fromSeat && fromSeat !== me ? `${fromSeat.name}'s ${from.zone}` : `their ${from.zone}`;
          const where = to === me ? `their ${a.zone}` : `${to.name}'s ${a.zone}`;
          this.note(`${me.name} moved ${what} from ${whence} to ${where}.`);
        }
        return yes;
      }
      case 'tap':
        if (!inPlay) return {};
        c.tapped = typeof a.tapped === 'boolean' ? a.tapped : !c.tapped;
        return yes;
      case 'turnOver':
        // Double-faced cards transform; the rest turn face down or up.
        if (!inPlay) return {};
        if (c.back && !c.faceDown && !a.faceDown) c.transformed = !c.transformed;
        else c.faceDown = !c.faceDown;
        return yes;
      case 'counter':
        if (!inPlay) return {};
        c.counters = Math.trunc(clamp(c.counters + clamp(a.by, -20, 20), -99, 99));
        return yes;
      case 'copy': {
        if (!inPlay || this.cards.size > 2500) return {};
        const t = { ...c, id: uid(), token: true, commander: false, tapped: false, counters: 0, handedFrom: null, x: clamp(c.x + 0.05, 0, 1), y: clamp(c.y + 0.05, 0, 1) };
        this.cards.set(t.id, t);
        this.seat(c.holder).piles.battlefield.push(t.id);
        this.note(`${me.name} made a token copy of ${c.faceDown ? 'a face-down card' : c.name}.`);
        return yes;
      }
      case 'draw': {
        const n = Math.trunc(clamp(a.n ?? 1, 1, 20));
        let drawn = 0;
        while (drawn < n && me.piles.library.length) { this.put(this.cards.get(me.piles.library[0]), me.id, 'hand'); drawn++; }
        if (!drawn) return {};
        this.note(`${me.name} drew ${drawn === 1 ? 'a card' : `${drawn} cards`}.`);
        return yes;
      }
      case 'mill': {
        const top = this.cards.get(me.piles.library[0]);
        if (!top) return {};
        const zone = a.zone === 'exile' ? 'exile' : 'graveyard';
        this.put(top, me.id, zone);
        this.note(`${me.name} put ${top.name} from their library into ${zone === 'exile' ? 'exile' : 'their graveyard'}.`);
        return yes;
      }
      case 'shuffle':
        this.shuffleLibrary(me);
        this.note(`${me.name} shuffled their library.`);
        return yes;
      case 'search':
        if (!a.quiet) this.note(`${me.name} is looking through their library.`);
        return { changed: !a.quiet, reply: { type: 'library', cards: this.libraryFor(me) } };
      case 'newHand': {
        for (const hid of [...me.piles.hand]) this.put(this.cards.get(hid), me.id, 'library');
        this.shuffleLibrary(me);
        let drawn = 0;
        while (drawn < 7 && me.piles.library.length) { this.put(this.cards.get(me.piles.library[0]), me.id, 'hand'); drawn++; }
        this.note(`${me.name} shuffled their hand away and drew ${drawn}.`);
        return yes;
      }
      case 'untapAll':
        for (const bid of me.piles.battlefield) this.cards.get(bid).tapped = false;
        this.note(`${me.name} untapped everything.`);
        return yes;
      case 'life': {
        const who = this.seat(a.player) || me;
        const was = who.life;
        who.life = Math.trunc(clamp(a.set !== undefined ? a.set : who.life + clamp(a.by, -999, 999), -999, 999));
        this.noteLife(me, who, who.life - was);
        return yes;
      }
      case 'commanderDamage': {
        const who = this.seat(a.player) || me;
        const cmd = this.cards.get(a.commander);
        if (!cmd?.commander || cmd.owner === who.id) return {};
        const was = who.commanderDamage[cmd.id] || 0;
        const now = Math.trunc(clamp(was + clamp(a.by, -99, 99), 0, 99));
        if (now === was) return {};
        if (now) who.commanderDamage[cmd.id] = now; else delete who.commanderDamage[cmd.id];
        who.life = Math.trunc(clamp(who.life - (now - was), -999, 999));
        this.note(`${who.name} has taken ${now} commander damage from ${cmd.name}.`);
        return yes;
      }
      case 'startOver': {
        for (const card of [...this.cards.values()]) {
          if (card.owner === me.id) this.put(card, me.id, card.token ? 'graveyard' : 'library');
          else if (card.token && card.holder === me.id) this.put(card, me.id, 'graveyard');
        }
        this.shuffleLibrary(me);
        this.sendCommandersHome(me);
        me.life = this.life;
        me.commanderDamage = {};
        this.note(`${me.name} started over (life ${me.life}).`);
        return yes;
      }
      case 'seat': {
        const who = this.seat(a.player);
        const place = Math.trunc(Number(a.place));
        if (!who || ![0, 1, 2, 3].includes(place) || who.place === place) return {};
        const there = this.seats.find((s) => s.place === place);
        if (there) there.place = who.place;
        who.place = place;
        this.note(`${me.name} changed the seating.`);
        return yes;
      }
      case 'rename': {
        const name = cleanText(a.name, 24);
        if (!name || name === me.name) return {};
        this.note(`${me.name} is now ${name}.`);
        me.name = name;
        return yes;
      }
      case 'roll': {
        const sides = [2, 6, 20].includes(a.sides) ? a.sides : 20;
        const n = crypto.randomInt(sides) + 1;
        const result = sides === 2 ? (n === 1 ? 'Heads' : 'Tails') : String(n);
        const text = sides === 2 ? `${me.name} flipped a coin: ${result.toLowerCase()}.` : `${me.name} rolled a d${sides}: ${result}.`;
        this.roll = { id: uid(), by: me.id, sides, result, text };
        this.note(text);
        return yes;
      }
      default:
        return {};
    }
  }

  // A burst of taps on a life counter becomes one log line.
  noteLife(me, who, by) {
    if (!by) return;
    const key = `${me.id}>${who.id}`;
    const last = this.log[this.log.length - 1];
    const whose = who === me ? 'their' : `${who.name}'s`;
    if (last?.key === key && Date.now() - last.at < 5000) {
      last.total += by;
      last.at = Date.now();
      last.text = `${me.name} changed ${whose} life by ${last.total > 0 ? '+' : ''}${last.total} (now ${who.life}).`;
    } else {
      this.note(`${me.name} changed ${whose} life by ${by > 0 ? '+' : ''}${by} (now ${who.life}).`, { key, total: by });
    }
  }
}
