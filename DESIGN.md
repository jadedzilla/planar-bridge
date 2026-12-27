# Planar Bridge design spec

One set of rules for every screen. The values are CSS variables at the top of `public/app.css`; use the variable, not the number.

Apple's Human Interface Guidelines are the base. When systems disagree, usability and accessibility decide first, then Apple. Each other system supplies one thing:

| Source | What we take |
| --- | --- |
| Apple HIG | Text styles, 44pt controls, contrast, safe areas, motion, alternatives to gestures |
| Fluent 2 | The 4px base unit, and tokens instead of raw values |
| Atlassian | Rhythm: small steps inside a component, large steps between sections |
| Carbon | Fixed spacing tokens. Screen size changes which token is used, never its value |
| Material 3 | Window classes by width and height, and small controls with a larger touch area |
| Ant Design | Equal-width columns with a gutter from the spacing scale. Not its 24 columns: this is a table, not a dashboard |

## Spacing

One scale: **4, 8, 12, 16, 24, 32, 48**. Nothing in between (no 6, 10, 14).

| Token | Use |
| --- | --- |
| 4 | Label to its field, icon padding |
| 8 | Between buttons, between chips, dot to name |
| 12 | Inside inputs and rows |
| 16 | Between blocks, inside boxes, phone margins |
| 24 | Above a new heading, tablet margins and sheet padding |
| 32, 48 | Clearance around fixed parts of the screen |

Small nudges that aren't layout (a badge overhanging a corner, a card lifting) may use a transform or offset.

## Type

Apple's iOS text styles, in `rem` so they follow the browser's text size. System font. Nothing below 11px.

| Token | Size / line | Use |
| --- | --- | --- |
| `title-1` | 28 / 34 bold | App name, my life total |
| `title-2` | 22 / 28 bold | Life total on phones, − and + |
| `title-3` | 20 / 25 semibold | Sheet titles, other life totals |
| `headline` | 17 / 22 semibold | Section headings, player names |
| `body` | 17 / 22 | Inputs (also stops iOS zooming in on them) |
| `subhead` | 15 / 20 | Buttons and general text |
| `footnote` | 13 / 18 | Labels, notes, chips, bands |
| `caption` | 11 / 13 | Pile labels, counts |

Sentence case everywhere.

## Layout

| Class | When | Margin | Side bands | Hand (height / card) |
| --- | --- | --- | --- | --- |
| Compact width | under 600px wide | 16 | 32 | 104 / 64 |
| Compact height | under 480px tall | by width | by width | 104 / 64 |
| Medium height | under 900px tall | 24 | 44 | 136 / 88 |
| Expanded | everything else | 24 | 44 | 152 / 96 |

- The top 52px belongs to the corner buttons and the top band. The band stays clear of the buttons and the playmat starts below them.
- Bands are size containers: hand and board counts show when they fit.
- Under 600px in either direction, the home screen's deck drawer follows the form instead of covering it.
- Phones on their side stack piles two high, not three.
- Sheets are centred, up to 704px wide. On phones they rise from the bottom at full width.
- Groups of equal actions use `.action-grid`; pictures of cards use columns of at least 88px.
- Everything fixed to a screen edge adds the matching `--safe-*` inset.

## Components

- **Buttons** are 44px tall. One `primary` per decision. `danger` for what can't be undone.
- **Small buttons and chips** are drawn at 36px with a 44px touch area, so keep 8px between them.
- **Sheets** start with `sheetHead(title)`: title on the left, one closing button on the right, always in view.
- **Callouts** ask for confirmation or explain a consequence.
- **Corners** are 4, 8 (controls), 12 (boxes), 16 (sheets, bands) or fully round.

## Accessibility

- Text contrast is at least 4.5:1; input outlines at least 3:1. Dice use dark ink because white fails on the seat colours.
- Colour never carries meaning alone: selected chips get a tick, players have names, cards say who owns them in their menu.
- Sending a card anywhere has a way without dragging: its menu lists every zone and player. (Placing a card at an exact spot, or reordering your hand, still needs a drag.)
- Everything works from a keyboard. Enter or Space opens a card, pile or band; Escape closes; focus stays in an open sheet and returns afterwards.
- Every control has a spoken name. Messages are announced.
- Browser zoom is allowed. Only the table itself ignores pinching, since fingers there move cards.
- `prefers-reduced-motion` stops animation; `prefers-contrast: more` strengthens text and lines.

## Exceptions

- **Side bands on phones** are 32px wide, above Apple's 28pt minimum, to leave room for the playmat. They are hundreds of pixels long.
- **Life buttons in table view on a sideways phone** are 44 × 32.
- **Phones hide the invite code and Draw button.** The code is in the menu; tapping the library draws.
- **Physical objects** (cards, stacks, stitching, foil) keep real-world proportions, not the corner or spacing scales. Mats shrunk in table view have text below 11px; tap Table again to read it.

## Checking a change

Look at 320 × 568, 390 × 844, 844 × 390, 820 × 1180, 1180 × 820 and 1440 × 900, then at 200% text. Nothing should overlap, clip or scroll sideways.
