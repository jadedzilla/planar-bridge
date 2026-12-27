# Planar Bridge design spec

**Colour means a player.** Each player is a solid block of their colour with one big number, their life total, on the side of the screen that faces them. Everything else is a cool neutral, so the blocks and the cards are the only things that stand out. Selected and main actions use ink, never a colour.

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
| 32, 48 | Between columns and around the home screen |

Small nudges that aren't layout (a badge overhanging a corner, a card lifting) may use a transform or offset.

## Colour

Roles, each with a light and a dark value; the device's setting picks. Use the role, not the hex.

| Role | Use |
| --- | --- |
| `bg`, `mat`, `surface`, `group` | Room, playing surface, sheets and panels, boxes inside them |
| `ink`, `on-ink` | Text; main buttons, selected choices, counts |
| `muted` | Notes and labels |
| `fill`, `fill-strong` | Buttons and empty spots; hover |
| `line`, `line-control` | Dividers; input outlines |
| `danger` | Text of actions that can't be undone |
| `on-player` | Text on any player's colour |

Player colours are set in `server.js`: gold `#f5bb48`, blue `#6cb4ff`, coral `#ff8a7a`, green `#5fd099`. They are the same in light and dark and always carry dark text. Don't use them for anything but players.

## Type

Apple's iOS text styles, in `rem` so they follow the browser's text size. System font. Nothing below 11px. Sentence case everywhere.

| Token | Size / line | Use |
| --- | --- | --- |
| `large-title` | 34 / 41 bold | App name |
| `title-3` | 20 / 25 semibold | Sheet and section titles |
| `headline` | 17 / 22 semibold | Headings inside a sheet, names |
| `body` | 17 / 22 | Inputs (also stops iOS zooming in on them), menu rows |
| `subhead` | 15 / 20 | Buttons and general text |
| `footnote` | 13 / 18 | Labels, notes, chips |
| `caption` | 11 / 13 | Pile labels |

Life totals use the rounded system face at 56 (mine), 40 (other players) or 28 (where space is short).

## Layout

| Class | When | Margin | Players | Dock height / card |
| --- | --- | --- | --- | --- |
| Compact width | under 600px wide | 16 | row along the top | 160 / 64 |
| Compact height | under 480px tall | by width | sides 72 wide | 104 / 60 |
| Medium width | under 840px wide | 24 | sides 72 wide | by height |
| Medium height | under 900px tall | 24 | by width | 136 / 84 |
| Expanded | everything else | 24 | sides 96 wide | 152 / 96 |

- The table has fixed regions that never overlap: toolbar and the player across at the top, a player at each side, the mat in the middle, and a dock with my life, my hand and the Hand button.
- Hiding the hand shrinks the dock to one row and gives the space to the mat.
- The home screen has two columns, one when there isn't room. From an invite link, joining comes first.
- Phones on their side stack piles two high, not three.
- Sheets are centred, up to 640px wide. On phones they rise from the bottom at full width.
- Groups of equal actions use `.action-grid`; pictures of cards use columns of at least 88px.
- Everything fixed to a screen edge adds the matching `--safe-*` inset.

## Components

- **Buttons** are 44px tall. One `primary` per decision. `danger` for what can't be undone.
- **Segmented** picks one of two to four short options.
- **Menu groups** hold rows of related actions; what they do decides the group.
- **Small buttons and chips** are drawn at 36px with a 44px touch area, so keep 8px between them.
- **Sheets** start with `sheetHead(title)`: title on the left, one closing button on the right, always in view.
- **Callouts** ask for confirmation or explain a consequence.
- **Corners** are 4, 8 (controls), 12 (boxes) or 16 (players, mats, sheets).

## Accessibility

- Text contrast is at least 4.5:1; input outlines at least 3:1. Text on a player's colour is at least 7:1.
- Colour never carries meaning alone: selected choices invert light and dark, players have names, a card's menu says who owns it.
- Sending a card anywhere has a way without dragging: its menu lists every zone and player. (Placing a card at an exact spot, or reordering your hand, still needs a drag.)
- Everything works from a keyboard. Enter or Space opens a card, pile or player; Escape closes; focus stays in an open sheet and returns afterwards.
- Every control has a spoken name. Messages are announced.
- Browser zoom is allowed. Only the table itself ignores pinching, since fingers there move cards.
- `prefers-reduced-motion` stops animation; `prefers-contrast: more` strengthens text and lines.

## Exceptions

- **Life buttons in table view on a sideways phone** are 44 × 32.
- **Phones hide the invite code and Draw button.** The code is in the menu; tapping the library draws.
- **Physical objects** (cards, foil) keep real-world proportions, not the corner or spacing scales. Mats shrunk in table view have text below 11px; tap Table again to read it.

## Checking a change

Look at 320 × 568, 390 × 844, 844 × 390, 820 × 1180, 1180 × 820 and 1440 × 900, in light and dark, then at 200% text. Nothing should overlap, clip or scroll sideways.
