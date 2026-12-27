# Planar Bridge

A MTG digital playmat designed for touchscreens and in person play.

This is an early prototype: a shared virtual table for up to 4 Magic: The Gathering players, in the browser on desktop and phone.

## Run it

```
npm install
npm start        # http://localhost:3000
```

Open the page, create a session, and send the invite link (or the 5 letter code) to the other players.
Everyone must be able to reach the same server, so for play over the internet it has to be hosted somewhere.

## What it does

- Built for in-person play with one tablet per player. Your playmat fills the whole screen.
- Each edge of the screen faces another player at the table (left, across, right). Flick a card toward an edge to send it to that player's tablet, where it slides in from your side.
- The other players' boards run along the top of your screen. Drag a card onto one to put it exactly there, or hold a card for a panel with every move. Tap a board to open it.
- Set who sits where under Menu → Seating. It applies to every tablet.
- Sessions of up to 4 players, joined by link (`/s/CODE`) or code. Reloading the page puts you back in your seat.
- Battlefield, library, graveyard, exile, and a private hand drawer you can tuck away.
- Tap a battlefield card to tap/untap it. Transform double-faced cards, turn cards face down, add counters.
- Library: tap to draw, drag to move the top card, search (only you see it), shuffle, mill.
- Life totals with starting life 20, 30 or 40.
- Commander damage, counted for each commander separately and taken off life. Tap a life total to open it.
- The app does not track turns or enforce rules.
- Deck import: paste a text deck list (Moxfield, Archidekt, Arena, MTGO exports). Card data and images come from the Scryfall API.
- Saved decks: import decks on the home screen before joining, pick one, and it is shuffled into your library when you sit down. Decks are saved in the browser on that device (no accounts).
- Custom card art: give any card in a saved deck your own picture (Art under the deck on the home screen). Pick cards one at a time, or drop a batch of files and they're matched to cards by file name. Double-faced cards can have art for each face. Everyone at the table sees it.
- Hidden information: hands and libraries are never sent to other players.
- Full screen from the menu. On iPad, use Share → Add to Home Screen for a full-screen app.

## Structure

- `server.js` — Node HTTP + WebSocket server; holds each session's table in memory.
- `public/` — the web client (plain HTML/CSS/JS, no build step).

Sessions live in memory only: restarting the server ends all games.

## License

GPL-3.0, see `LICENSE`. The glass is drawn by [glascii](https://github.com/myalydev/glascii) by Aly Yu (MIT), bundled in `public/vendor/glascii.js` with its license.

## Design

[DESIGN.md](DESIGN.md) holds the rules for spacing, type, controls, layout and accessibility. The values live as tokens at the top of `public/app.css`.
