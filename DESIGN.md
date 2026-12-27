# Planar Bridge design spec

One spec for every screen, made for iPad first. The values are CSS variables at the top of `public/app.css`; use the variable, not the number.

## Principles

1. **Two layers.** The table (playmat and cards) is solid and fills the screen. Controls float above it as Liquid Glass.
2. **The table stays in view.** All four boards are on screen. Menus open beside the table and barely dim it.
3. **Cards look like cards.** They keep a real card's tight corners and proportions; controls are rounder, so the two are never confused.
4. **A player is a life token.** Their colour, holding their life total, is their sign everywhere. No other fill uses player colours.
5. **Things sit where they're used.** Life, hand and zones share the bottom edge, near your hands. Opponents run along the top, in the order they sit.

## Liquid Glass

From Apple's guidance on materials, as far as a web page can follow it.

- **Only for controls:** the toolbar, opponents' tiles, life, zones, panels and messages. Cards, playmats and the hand are never glass.
- **Never glass on glass.** Buttons on glass are a light fill (`--raised`). Miniature playmats are set into it (`--well`).
- **Two weights:** thin on the table, thick where there's a lot to read. On a lens they are `--tint` and `--tint-thick`; on plain glass `--glass` and `--glass-thick`.
- **Readable over any picture.** The tint sits under everything but the outer 4, which has no text. On plain glass, `--glass-fx` blurs what's behind and narrows its range of brightness: darker in dark mode, lighter in light mode. Check text over plain white and plain black playmats.
- **Curves share a centre.** Glass is 20; what sits 8 inside it is 12.
- **Light bends at the edge.** [glascii](https://github.com/myalydev/glascii) draws it (`glass.js`), with low settings: glass should be noticed second, after the cards.
  - Panels on the playmat bend a picture of the playmat, in every browser.
  - Panels that open over cards bend what's really there in Chrome and Edge. Safari, so every browser on iPad, can't do that: it blurs, and lights the edge. `?glass=safari` shows this in another browser.
  - Messages, and panels on phones, are plain glass: a blur and a faint line, `--rim`. So is everything if glascii doesn't load.
  - A panel's lens is an empty layer behind its content. While a card is dragged, panels over cards only blur.
- **Up to three toolbar groups:** play, look, table.
- **One tinted control per decision.** Tint is `--accent`.
- **It responds:** a pressed control grows slightly and lights up.
- **Solid instead,** when the device asks for less transparency or more contrast, or with Reduce transparency in the menu. The menu switch is there because not every browser passes the device's setting on.

## Where the rules come from

Apple's Human Interface Guidelines are the base. When systems disagree, usability and accessibility decide first, then Apple.

| Source | What we take |
| --- | --- |
| Apple HIG | Text sizes, 44pt controls, contrast, safe areas, reduced motion, an alternative to every gesture |
| Material 3 | Window classes by width and height; a navigation rail that becomes a bottom bar; side panel that becomes a bottom sheet |
| Atlassian | The 8px scale: small steps inside a component, large steps between sections |
| Carbon | A 4 / 8 / 12 column grid, and tokens whose value never changes with screen size |
| Ant Design | Dividing the whole grid between regions, with one gutter everywhere |
| Fluent 2 | A 4px half step, and naming tokens by role |

## Spacing

One scale of 8px steps, with one 4px half step: **4, 8, 16, 24, 32, 48**.

| Token | Value | Use |
| --- | --- | --- |
| `--s-half` | 4 | Things that read as one: a label and its field, icon and text |
| `--s-1` | 8 | Between controls; inside small parts |
| `--s-2` | 16 | Between groups; inside panels; the grid on large windows |
| `--s-3` | 24 | Inside and between the home screen's panels |
| `--s-4`, `--s-6` | 32, 48 | Around whole sections; clearance above a bottom sheet |

How it's applied, so gaps come out even:

- **Glass** has the same space inside on all four sides: 8 on the table (4 on phones), 16 in panels, 24 on the home screen.
- **Panels** keep 16 between everything, the title included, and 8 between a heading and what it names. The close button lines up with the content below it.
- **Buttons side by side** share the width equally, 8 apart. A lone button in a panel is full width.
- **Cards** in a panel are 8 apart both ways.
- **The bottom row's height** comes from the card zones, so their margins stay equal; life and hand match it.
- **Messages** are small pieces of glass, one gap clear of the opponents or the bottom row.

Badges overhanging a corner and a card lifting are offsets, not spacing.

## Grid and windows

iPads come first; the others are kept working.

| Window | Columns | Gutter | Toolbar | Opponents | Bottom |
| --- | --- | --- | --- | --- | --- |
| iPad on its side: 840px and wider | 12 | 16 | Floating, left | Live boards | One row: life 2, hand 6, zones 4 columns |
| iPad upright: under 1100px in portrait | 8 or 12 | 16 | Floating, left | Live boards | Two rows: life and zones, then a larger hand |
| Phone upright: under 600px | 4 | 8 | One bar, bottom | Name and life | Two rows, life at a fixed 152px |
| Phone on its side: under 480px tall | by width | 8 | Floating, left | Name and life | One row: life 3, hand 5, zones 4 columns |

- Opponents always split the full width into three equal parts.
- The home screen uses 5 + 7 columns, or one column when there isn't room.
- Regions never overlap. The one exception is an opponent's board, which opens over your battlefield and nowhere else.
- On narrow windows the Hand button folds the hand away and gives the space to the battlefield.
- Everything on a screen edge adds the matching `--safe-*` inset.

## Boards

- A card's position is stored as a share of the free space, so every card is wholly in view on every screen.
- Card size comes from the battlefield's area (`cardWidthFor`), so boards look alike at any size.

## Type

The system font: San Francisco on Apple devices, with its rounded cut for life totals. Sizes are Apple's, in `rem`, on a 4px line grid. Nothing below 12px.

| Token | Size / line | Use |
| --- | --- | --- |
| `--t-life` | 48 / 56 bold, rounded | My life |
| `--t-display` | 34 / 40 bold | App name |
| `--t-title` | 22 / 28 bold | Panel titles, other life totals |
| `--t-heading` | 17 / 24 bold | Headings, names |
| `--t-body` | 17 / 24 | Text, fields, list rows |
| `--t-control` | 15 / 20 semibold | Buttons |
| `--t-small` | 13 / 16 | Notes |
| `--t-label` | 12 / 16 semibold | Navigation, zone labels, counts |

Sentence case everywhere.

## Colour

Roles, each with a dark and a light value; the device's setting picks. `wall` is the plain playmat, a soft blend of colours with no edges, `card-face` a card without a picture, `solid` what replaces glass. `accent` marks the main action, the current choice, focus and drop targets. `danger` is for what can't be undone.

Player colours are set in `server.js`: gold `#f2b134`, violet `#b39dfa`, coral `#ff8b78`, lime `#a5d65c`. They're the same in both themes and carry dark text.

## Components

- **Commander damage**: the crown and the highest total from one commander, under my life total and beside an opponent's hand count. A life total opens the panel.
- **Button** (`.btn`): 44px tall. One `primary` per decision.
- **Segments**: pick one of two to four.
- **List**: rows of related actions, 48px tall.
- **Box**: asks for a decision or explains a consequence.
- **Life token**: see principle 3. `dot` is the same sign without a number.
- **Panel**: every menu, form and pile. Starts with `sheetHead(title)`: title left, one closing button right, always in view.
- **Corners**: two sizes. `--r-glass` is 20 (16 on phones, where margins are tighter); `--r-inner` is 12, for everything on glass. What sits 4 inside either takes 4 off. Only dots and count badges are fully round.

## Accessibility

- Text is at least 4.5:1, field outlines and focus at least 3:1, text on player colours at least 7:1. On glass, that holds over white, black and strong colours.
- Colour never carries meaning alone: tokens hold a number or sit by a name, and a card's panel says who owns it.
- Dragging and flicking have an alternative: a card's panel moves it to any zone of any player. (Choosing an exact spot, or reordering the hand, still needs a drag.)
- Everything works from a keyboard. Enter or Space opens a card, zone or board; Escape closes; focus stays in an open panel and returns afterwards.
- Every control has a spoken name, and messages are announced.
- Browser zoom is allowed. Only the table ignores pinching, since fingers there move cards.
- `prefers-reduced-motion` stops animation; `prefers-contrast: more` strengthens text and lines.

## Exceptions

- **Life buttons in the table view of a phone on its side** are 44 × 32.
- **Zone labels** are hidden where four boards share a phone, and under 360px wide. The spots keep their icon and spoken name.
- **Short phones** hide the hand in the table view.
- **Cards** keep real proportions, corners and finishes.

## Checking a change

Look at 1180 × 820, 1366 × 1024 and 1133 × 744, each both ways round, then 390 × 844, 844 × 390 and 320 × 568, in light and dark, over a bright playmat, and at 200% text. Nothing should overlap, clip or scroll sideways.
