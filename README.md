# Planar Bridge

A shared Magic: The Gathering table for up to four players, built for playing in person with one tablet each. It also works on phones and desktop browsers.

## Run it

```
npm install
npm start        # http://localhost:3000
npm test
```

Start a table, then send the invite link (`/s/CODE`) or the five-letter code to everyone else. Everyone has to reach the same server, so to play over the internet it needs to be hosted somewhere (it runs fine on Render's free plan).

## How it plays

- Your playmat fills the screen. Each other edge faces the player sitting on that side: left, across, right.
- Flick a card toward an edge to send it to that player. It slides onto their mat from your side. You can also drop a card on their edge.
- Tap an edge to open that player's mat. **Table** zooms out to show all four mats at once, which is handy for the diagonal seat when you sit two to a side, and you can drag cards straight onto any mat from there.
- Battlefield, library, graveyard, exile, a command zone for commanders, and a hand drawer along the bottom.
- Tap a card on the battlefield to tap or untap it. Long-press any card for everything else: transform, face down, counters, token copies, moving it anywhere, giving it to someone.
- Tap your library to draw, long-press it to search, shuffle, mill or draw seven.
- Life totals and commander damage (21 from one commander is lethal). The app doesn't track turns or enforce rules.
- Dice and coin flips that everyone sees, and a game log.
- Hidden information stays hidden: nobody else's device is ever sent your hand or library.

## Decks

Decks are pasted as text exports from Moxfield, Archidekt, MTG Arena, MTGO, MTGGoldfish, TappedOut, Deckstats, ManaBox and similar. Card data and pictures come from the [Scryfall API](https://scryfall.com/docs/api). If a list doesn't say which card is the commander, the app works it out or asks. Foils marked `*F*` and etched foils marked `*E*` get a sheen that moves as the tablet tilts.

Decks are saved on the device (no accounts). Each deck can have its own card back and your own pictures for any of its cards. You can also use any picture as your playmat.

## Layout

- `server.js`, `server/`: Node HTTP and WebSocket server. Every table lives in memory, so restarting the server ends all games. Pictures players bring (playmats, card backs, card art) are uploaded over HTTP and kept with the table.
- `public/`: the web client. Plain HTML, CSS and JavaScript modules, no build step. All visuals are drawn in CSS and SVG apart from real card pictures.
- `test/`: tests for the table rules and the deck list reader.

## License

GPL-3.0, see `LICENSE`.
