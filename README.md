# Planar Bridge

A Magic: The Gathering table for in-person play, one tablet per player.

Every tablet looks at the same long table, two players a side. Your mat sits in front of you, the others sit where those players really are (beside you, across and diagonally across), and cards slide over the table when you throw them.

## Run it

```
npm install
npm start        # http://localhost:3000
npm test
```

Start a table on the home screen and send the invite link (or the 5 letter code) to the other players. Everyone has to reach the same server, so for play over the internet it has to be hosted somewhere.

## Playing

- **Your seat.** Your mat fills the screen with your hand along the bottom. Other players' name plates sit at their edge of the table.
- **The whole table.** Pinch out, double tap the bare table, or use the button top right to see all four mats. Pinch and drag to look around.
- **Lean over.** Tap a player's plate to look at their mat the right way up for them, then come back to your seat.
- **Cards.** Drag a card to move it, drop it on a pile or back in your hand. Throw it toward a player and it slides over to their mat. Tap a card on the table to tap it.
- **Lift.** Hold a card to pick it up and look at it, with everything you can do to it in a ring of buttons (transform, face down, counters, token copies, piles, library top or bottom).
- **Library.** Tap to draw, drag the top card anywhere, hold it for shuffle, search, mill, draw 7 and a new hand.
- **Life.** Your life is the dial in the corner: tap the top or bottom, or roll it with a finger. Hold it for everyone's life and commander damage.
- **Menu.** Table code and invite, dice and a coin, seating, change deck, your own playmat picture, the table log, start over and leave.

The app tracks life and commander damage, not turns. Players run the rest of the rules themselves.

## Decks

Paste a deck list from any deckbuilder's text export (Moxfield, Archidekt, Arena, MTGO, ManaBox and others). Card data and pictures come from Scryfall. When a Commander list doesn't mark its commander, you pick it from its legendary creatures.

Decks are saved on the device, no accounts. Each deck can have your own card art (one card at a time, or many pictures matched by file name) and your own card back. Everyone at the table sees them.

## Structure

- `server.js` starts `server/index.js`: HTTP, the live connection, and pictures players bring along.
- `server/table.js` is a table: seats, cards, and what each player is allowed to see.
- `public/shared/rules.js` holds rules used by both the server and the tablets.
- `public/js/` is the client, plain ES modules with no build step. `world.js` and `camera.js` lay out the table, `scene.js` draws it, `touch.js` handles fingers.

Tables live in memory, so restarting the server ends all games. Hands and libraries are never sent to other players.
