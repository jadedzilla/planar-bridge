// One table: up to four players, their cards, life totals and a short log.
// The server owns the truth. Players send small actions; each one gets back a
// copy of the table with everything they aren't allowed to see left out.

import crypto from 'node:crypto';

export const MAX_PLAYERS = 4;
export const ZONES = ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command'];
export const SEAT_COLORS = ['#e0a526', '#3b8fd9', '#d9534f', '#3fae6a'];
const LIVES = [20, 25, 30, 40];
const LOG_SIZE = 80;

const clamp = (v, lo, hi) => {
  v = Number(v);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
};
const text = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
// Card pictures only ever come from Scryfall's image servers.
const scryfallImage = (u) => (/^https:\/\/(cards|c1|c2)\.scryfall\.io\/[\w./-]+(\?\d+)?$/.test(String(u || '')) ? String(u).slice(0, 300) : '');
const newId = () => crypto.randomBytes(6).toString('base64url');

export function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export class Room {
  constructor(code, startingLife) {
    this.code = code;
    this.startingLife = LIVES.includes(startingLife) ? startingLife : 20;
    this.players = [];
    this.cards = new Map();
    this.log = [];
    this.flash = null; // the latest dice roll or coin flip, shown to everyone
    this.touched = Date.now();
  }

  player(id) {
    return this.players.find((p) => p.id === id) || null;
  }

  addLog(line, extra) {
    this.log.push({ t: Date.now(), text: line, ...extra });
    if (this.log.length > LOG_SIZE) this.log.shift();
  }

  // ---- Joining ----
  // Returns the player, or an error string. A returning player proves who they
  // are with the key they were given when they first sat down.
  join(name, playerId, key) {
    const back = playerId && this.player(playerId);
    if (back) {
      if (back.key !== key) return 'That seat belongs to someone else.';
      back.connected = true;
      return back;
    }
    if (this.players.length >= MAX_PLAYERS) return 'This table already has four players.';
    const colors = new Set(this.players.map((p) => p.color));
    const color = [0, 1, 2, 3].find((c) => !colors.has(c));
    // Seats go clockwise 0-3. The second player sits across from the first,
    // then the sides fill in.
    const taken = new Set(this.players.map((p) => p.pos));
    const pos = [0, 2, 1, 3].find((n) => !taken.has(n));
    const p = {
      id: crypto.randomUUID(),
      key: crypto.randomBytes(18).toString('base64url'),
      name: text(name, 24) || `Player ${color + 1}`,
      color,
      pos,
      life: this.startingLife,
      cmdDamage: {}, // commander card id -> damage this player has taken from it
      zones: Object.fromEntries(ZONES.map((z) => [z, []])),
      shuffles: 0,
      connected: true,
      assets: { mat: 0, back: 0 }, // versions of uploaded pictures
    };
    this.players.push(p);
    this.addLog(`${p.name} sat down.`);
    return p;
  }

  leave(p) {
    this.removeOwned(p.id);
    // Cards other people own that sat in front of this player go back to their owners.
    for (const z of ZONES) {
      for (const id of [...p.zones[z]]) {
        const c = this.cards.get(id);
        if (c) this.place(c, c.owner, 'graveyard');
      }
    }
    for (const other of this.players) {
      for (const id of Object.keys(other.cmdDamage)) if (!this.cards.has(id)) delete other.cmdDamage[id];
    }
    this.players = this.players.filter((x) => x !== p);
    this.addLog(`${p.name} left the table.`);
  }

  // ---- Cards ----
  removeOwned(ownerId) {
    for (const c of [...this.cards.values()]) {
      if (c.owner !== ownerId) continue;
      this.unzone(c);
      this.cards.delete(c.id);
    }
  }

  unzone(c) {
    const list = this.player(c.loc.player)?.zones[c.loc.zone];
    const i = list ? list.indexOf(c.id) : -1;
    if (i >= 0) list.splice(i, 1);
  }

  // Where a card sent from one player lands on another's battlefield: near
  // the edge that faces the sender, so it looks like it slid across the table.
  landingSpot(fromPlayer, toPlayer) {
    const rel = (fromPlayer.pos - toPlayer.pos + 4) % 4;
    const jitter = () => (crypto.randomInt(1000) / 1000 - 0.5) * 0.16;
    if (rel === 1) return { x: 0.02 + Math.abs(jitter()) / 2, y: 0.5 + jitter() * 2 };
    if (rel === 2) return { x: 0.5 + jitter() * 2, y: 0.02 + Math.abs(jitter()) / 2 };
    if (rel === 3) return { x: 0.98 - Math.abs(jitter()) / 2, y: 0.5 + jitter() * 2 };
    return { x: 0.5 + jitter() * 2, y: 0.6 + jitter() };
  }

  // Put a card into a zone. Library index 0 is the top. Returns false if the
  // move isn't allowed (only commanders use the command zone, and only their owner's).
  place(c, toId, zone, opts = {}) {
    const to = this.player(toId);
    if (!to || !ZONES.includes(zone)) return false;
    if ((zone === 'command' || c.loc.zone === 'command') && !c.commander) return false;
    if (zone === 'command' && toId !== c.owner) return false;
    // A token stops existing once it leaves the battlefield.
    if (c.token && zone !== 'battlefield') {
      this.unzone(c);
      this.cards.delete(c.id);
      return true;
    }
    this.unzone(c);
    const was = c.loc;
    c.loc = { player: toId, zone };
    if (zone !== 'battlefield') {
      c.tapped = false;
      c.counters = 0;
      c.faceDown = false;
      if (zone !== 'exile') c.transformed = false;
    } else {
      if (was.zone !== 'battlefield') c.tapped = false;
      c.x = clamp(opts.x ?? 0.1 + crypto.randomInt(400) / 1000, 0, 1);
      c.y = clamp(opts.y ?? 0.2 + crypto.randomInt(500) / 1000, 0, 1);
      if (opts.faceDown !== undefined) c.faceDown = !!opts.faceDown;
    }
    const list = to.zones[zone];
    if (zone === 'library') {
      if (opts.bottom) list.push(c.id);
      else list.splice(clamp(opts.index ?? 0, 0, list.length), 0, c.id);
    } else if (opts.index !== undefined && zone !== 'battlefield') {
      list.splice(clamp(Math.trunc(opts.index), 0, list.length), 0, c.id);
    } else {
      list.push(c.id); // the battlefield's last card is drawn on top
    }
    return true;
  }

  commandersHome(p) {
    for (const c of this.cards.values()) if (c.owner === p.id && c.commander) this.place(c, p.id, 'command');
  }

  shuffleLibrary(p) {
    shuffle(p.zones.library);
    p.shuffles++;
  }

  loadDeck(p, list, art) {
    this.removeOwned(p.id);
    for (const other of this.players) {
      for (const id of Object.keys(other.cmdDamage)) if (!this.cards.has(id)) delete other.cmdDamage[id];
    }
    const cards = Array.isArray(list) ? list.slice(0, 300) : [];
    for (const src of cards) {
      const c = {
        id: newId(),
        owner: p.id,
        name: text(src.name, 140) || 'Card',
        img: scryfallImage(src.img),
        back: scryfallImage(src.back),
        finish: src.finish === 'foil' || src.finish === 'etched' ? src.finish : '',
        commander: !!src.commander,
        art: art && art.has(src.art) ? src.art : '',
        artBack: art && art.has(src.artBack) ? src.artBack : '',
        loc: { player: p.id, zone: 'library' },
        tapped: false, faceDown: false, transformed: false, counters: 0, x: 0, y: 0,
      };
      this.cards.set(c.id, c);
      p.zones.library.push(c.id);
    }
    this.shuffleLibrary(p);
    this.commandersHome(p);
    p.life = this.startingLife;
    p.cmdDamage = {};
    this.addLog(`${p.name} brought a ${cards.length} card deck and shuffled it.`);
  }

  // ---- What one player may see ----
  view(viewerId) {
    const seen = (c) => {
      const z = c.loc.zone;
      if (z === 'library') return false;
      if (z === 'hand') return c.loc.player === viewerId;
      if (c.faceDown) return c.loc.player === viewerId; // you can peek at your own face-down cards
      return true;
    };
    const now = Date.now();
    const card = (id) => {
      const c = this.cards.get(id);
      const v = { id: c.id, owner: c.owner };
      if (c.commander) v.commander = true;
      if (c.token) v.token = true;
      if (c.loc.zone === 'battlefield') Object.assign(v, { x: c.x, y: c.y, tapped: c.tapped, faceDown: c.faceDown, counters: c.counters });
      if (c.sentFrom && now - c.sentAt < 5000) Object.assign(v, { from: c.sentFrom, sentAt: c.sentAt });
      if (seen(c)) {
        Object.assign(v, { name: c.name, img: c.img, back: c.back, transformed: c.transformed });
        if (c.finish) v.finish = c.finish;
        if (c.art) v.art = c.art;
        if (c.artBack) v.artBack = c.artBack;
      }
      return v;
    };
    return {
      code: this.code,
      startingLife: this.startingLife,
      you: viewerId,
      log: this.log.slice(-40).map(({ t, text: line }) => ({ t, text: line })),
      flash: this.flash,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: SEAT_COLORS[p.color],
        pos: p.pos,
        life: p.life,
        cmdDamage: p.cmdDamage,
        shuffles: p.shuffles,
        connected: p.connected,
        mat: p.assets.mat,
        cardBack: p.assets.back,
        commanders: [...this.cards.values()].filter((c) => c.owner === p.id && c.commander).map((c) => ({ id: c.id, name: c.name })),
        counts: Object.fromEntries(ZONES.map((z) => [z, p.zones[z].length])),
        zones: {
          hand: p.zones.hand.map(card),
          battlefield: p.zones.battlefield.map(card),
          graveyard: p.zones.graveyard.map(card),
          exile: p.zones.exile.map(card),
          command: p.zones.command.map(card),
        },
      })),
    };
  }

  // Every card in a player's library, in order, for that player only.
  libraryFor(p) {
    return p.zones.library.map((id) => {
      const c = this.cards.get(id);
      const v = { id: c.id, owner: c.owner, name: c.name, img: c.img, back: c.back };
      if (c.finish) v.finish = c.finish;
      if (c.art) v.art = c.art;
      if (c.artBack) v.artBack = c.artBack;
      return v;
    });
  }

  // ---- Actions ----
  // Applies one action from player `me`. Returns { changed, reply } where
  // reply is a message for the sender only.
  act(me, msg) {
    const cardId = msg.cardId === 'LIBRARY_TOP' ? me.zones.library[0] : msg.cardId;
    const c = typeof cardId === 'string' ? this.cards.get(cardId) : null;
    const onBattlefield = c && c.loc.zone === 'battlefield';
    const name = (card) => card.name;
    this.touched = Date.now();

    switch (msg.type) {
      case 'move': {
        if (!c) return {};
        const to = this.player(msg.toPlayer);
        if (!to) return {};
        const from = { ...c.loc };
        const zone = String(msg.toZone);
        const wasHidden = from.zone === 'library' || from.zone === 'hand';
        const crossing = from.player !== to.id;
        let spot = { x: msg.x, y: msg.y };
        if (zone === 'battlefield' && crossing && (msg.x === undefined || msg.y === undefined)) {
          spot = this.landingSpot(this.player(from.player) || me, to);
        }
        if (!this.place(c, to.id, zone, { ...spot, index: msg.index, bottom: msg.bottom, faceDown: msg.faceDown })) return {};
        if (crossing) { c.sentFrom = from.player; c.sentAt = Date.now(); } else c.sentFrom = null;
        if (from.player !== to.id || from.zone !== zone) {
          const hiddenNow = zone === 'library' || zone === 'hand' || c.faceDown;
          const what = wasHidden && hiddenNow ? 'a card' : name(c);
          const fromP = this.player(from.player);
          const where = to.id === me.id ? `their ${zone}` : `${to.name}'s ${zone}`;
          const whence = fromP && fromP.id !== me.id ? `${fromP.name}'s ${from.zone}` : from.zone;
          this.addLog(`${me.name} moved ${what} from ${whence} to ${where}.`);
        }
        return { changed: true };
      }
      case 'tap': {
        if (!onBattlefield) return {};
        c.tapped = msg.tapped === undefined ? !c.tapped : !!msg.tapped;
        return { changed: true };
      }
      case 'transform': {
        if (!onBattlefield && c?.loc.zone !== 'exile') return {};
        if (!c.back) return {};
        c.transformed = !c.transformed;
        this.addLog(`${me.name} turned ${name(c)} over.`);
        return { changed: true };
      }
      case 'faceDown': {
        if (!onBattlefield) return {};
        c.faceDown = !c.faceDown;
        return { changed: true };
      }
      case 'counter': {
        if (!onBattlefield) return {};
        c.counters = clamp(Math.trunc(c.counters + clamp(msg.delta, -20, 20)), -99, 99);
        return { changed: true };
      }
      case 'copy': {
        // A token copy of a card on the battlefield, beside the original.
        if (!onBattlefield || this.cards.size > 2000) return {};
        const t = { ...c, id: newId(), token: true, commander: false, tapped: false, counters: 0, sentFrom: null };
        t.loc = { ...c.loc };
        t.x = clamp(c.x + 0.05, 0, 1);
        t.y = clamp(c.y + 0.05, 0, 1);
        this.cards.set(t.id, t);
        this.player(c.loc.player).zones.battlefield.push(t.id);
        this.addLog(`${me.name} made a token copy of ${c.faceDown ? 'a face-down card' : name(c)}.`);
        return { changed: true };
      }
      case 'draw': {
        const n = Math.trunc(clamp(msg.n ?? 1, 1, 20));
        let drawn = 0;
        while (drawn < n && me.zones.library.length) {
          this.place(this.cards.get(me.zones.library[0]), me.id, 'hand');
          drawn++;
        }
        if (drawn) this.addLog(`${me.name} drew ${drawn} card${drawn === 1 ? '' : 's'}.`);
        return { changed: drawn > 0 };
      }
      case 'mill': {
        const top = me.zones.library[0] && this.cards.get(me.zones.library[0]);
        if (!top) return {};
        const zone = msg.toZone === 'exile' ? 'exile' : 'graveyard';
        this.place(top, me.id, zone);
        this.addLog(`${me.name} put ${name(top)} from the top of their library into ${zone === 'exile' ? 'exile' : 'their graveyard'}.`);
        return { changed: true };
      }
      case 'shuffle': {
        this.shuffleLibrary(me);
        this.addLog(`${me.name} shuffled their library.`);
        return { changed: true };
      }
      case 'search': {
        if (!msg.quiet) this.addLog(`${me.name} is searching their library.`);
        return { changed: !msg.quiet, reply: { type: 'library', cards: this.libraryFor(me) } };
      }
      case 'mulligan': {
        // Hand back into the library, shuffle, draw seven.
        for (const id of [...me.zones.hand]) this.place(this.cards.get(id), me.id, 'library');
        this.shuffleLibrary(me);
        let drawn = 0;
        while (drawn < 7 && me.zones.library.length) {
          this.place(this.cards.get(me.zones.library[0]), me.id, 'hand');
          drawn++;
        }
        this.addLog(`${me.name} shuffled their hand away and drew ${drawn}.`);
        return { changed: true };
      }
      case 'untapAll': {
        for (const id of me.zones.battlefield) this.cards.get(id).tapped = false;
        this.addLog(`${me.name} untapped everything.`);
        return { changed: true };
      }
      case 'life': {
        const target = this.player(msg.playerId) || me;
        const before = target.life;
        if (msg.set !== undefined) target.life = Math.trunc(clamp(msg.set, -999, 999));
        else target.life = Math.trunc(clamp(target.life + clamp(msg.delta, -999, 999), -999, 999));
        this.logLife(me, target, target.life - before);
        return { changed: true };
      }
      case 'cmdDamage': {
        // Damage `target` has taken from one commander. It comes off their life too.
        const target = this.player(msg.playerId) || me;
        const cmd = this.cards.get(msg.commanderId);
        if (!cmd || !cmd.commander || cmd.owner === target.id) return {};
        const was = target.cmdDamage[cmd.id] || 0;
        const now = Math.trunc(clamp(was + clamp(msg.delta, -99, 99), 0, 99));
        if (now === was) return {};
        target.cmdDamage[cmd.id] = now;
        if (!now) delete target.cmdDamage[cmd.id];
        target.life = Math.trunc(clamp(target.life - (now - was), -999, 999));
        this.addLog(`${target.name} has taken ${now} commander damage from ${name(cmd)}.`);
        return { changed: true };
      }
      case 'reset': {
        // Every card this player owns goes home, shuffled; commanders to the command zone.
        for (const card of [...this.cards.values()]) {
          if (card.owner !== me.id) continue;
          if (card.token) { this.unzone(card); this.cards.delete(card.id); continue; }
          this.place(card, me.id, 'library');
        }
        // Tokens made from someone else's cards that sit in front of me go too.
        for (const id of [...me.zones.battlefield]) {
          const card = this.cards.get(id);
          if (card?.token) { this.unzone(card); this.cards.delete(id); }
        }
        this.shuffleLibrary(me);
        this.commandersHome(me);
        me.life = this.startingLife;
        me.cmdDamage = {};
        this.addLog(`${me.name} started over: cards shuffled back in, life ${me.life}.`);
        return { changed: true };
      }
      case 'seat': {
        const target = this.player(msg.playerId);
        const pos = Math.trunc(Number(msg.pos));
        if (!target || ![0, 1, 2, 3].includes(pos) || target.pos === pos) return {};
        const other = this.players.find((p) => p.pos === pos);
        if (other) other.pos = target.pos;
        target.pos = pos;
        this.addLog(`${me.name} changed the seating.`);
        return { changed: true };
      }
      case 'rename': {
        const n = text(msg.name, 24);
        if (!n || n === me.name) return {};
        this.addLog(`${me.name} is now called ${n}.`);
        me.name = n;
        return { changed: true };
      }
      case 'roll': {
        const sides = [2, 6, 20].includes(Number(msg.sides)) ? Number(msg.sides) : 20;
        const n = crypto.randomInt(sides) + 1;
        const result = sides === 2 ? (n === 1 ? 'heads' : 'tails') : String(n);
        const line = sides === 2 ? `${me.name} flipped a coin: ${result}.` : `${me.name} rolled a d${sides}: ${result}.`;
        this.flash = { id: newId(), by: me.id, sides, result, text: line };
        this.addLog(line);
        return { changed: true };
      }
      default:
        return {};
    }
  }

  // Life changes come as bursts of taps, so a burst becomes one log line.
  logLife(me, target, delta) {
    if (!delta) return;
    const key = `${me.id}>${target.id}`;
    const last = this.log[this.log.length - 1];
    const whose = target.id === me.id ? 'their' : `${target.name}'s`;
    if (last && last.lifeKey === key && Date.now() - last.t < 5000) {
      last.total += delta;
      last.t = Date.now();
      last.text = `${me.name} changed ${whose} life by ${last.total > 0 ? '+' : ''}${last.total} (now ${target.life}).`;
      return;
    }
    this.addLog(`${me.name} changed ${whose} life by ${delta > 0 ? '+' : ''}${delta} (now ${target.life}).`, { lifeKey: key, total: delta });
  }
}
