# Planar Bridge design spec

One spec for every screen. The values are CSS variables at the top of `public/app.css`; use the variable, not the number.

## Principles

1. **The table stays in view.** All four boards are on screen. Menus open beside the table, not over it.
2. **Cards are the only tight-cornered rectangles.** Anything you press is a capsule, so a control never looks like a card.
3. **A player is a life token.** Their colour, holding their life total, is their sign everywhere. No other fill uses player colours.
4. **Things sit where they're used.** Life, hand and zones share the bottom edge, near your hands. Opponents run along the top, in the order they sit.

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

Badges overhanging a corner and a card lifting are offsets, not spacing.

## Grid and windows

| Window | Columns | Gutter | Navigation | Opponents | Bottom |
| --- | --- | --- | --- | --- | --- |
| Expanded: 840px and wider | 12 | 16 | Rail | Live boards | One row: life 2, hand 6, zones 4 columns |
| Medium: 600 to 839px | 8 | 16 | Rail | Live boards | Two rows: life 3 and zones 5 columns, then hand |
| Compact: under 600px | 4 | 8 | Bottom bar | Name and life | Two rows, life at a fixed 144px |
| Short: under 480px tall | by width | 8 | Rail | Name and life | One row: life 3, hand 5, zones 4 columns |

- Opponents always split the full width into three equal parts.
- The home screen uses 5 + 7 columns, or one column when there isn't room.
- Regions never overlap. The one exception is an opponent's board, which opens over your battlefield and nowhere else.
- On narrow windows the Hand button folds the hand away and gives the space to the battlefield.
- Everything on a screen edge adds the matching `--safe-*` inset.

## Boards

- A card's position is stored as a share of the free space, so every card is wholly in view on every screen.
- Card size comes from the battlefield's area (`cardWidthFor`), so boards look alike at any size.

## Type

Atkinson Hyperlegible Next, made by the Braille Institute for readers with low vision. It keeps 0 and O, and 1, l and I apart, which matters for table codes. It's served with the app. Sizes are Apple's, in `rem`, on a 4px line grid. Nothing below 12px.

| Token | Size / line | Use |
| --- | --- | --- |
| `--t-life` | 40 / 48 bold | My life |
| `--t-display` | 34 / 40 bold | App name |
| `--t-title` | 22 / 28 bold | Panel titles, other life totals |
| `--t-heading` | 17 / 24 bold | Headings, names |
| `--t-body` | 17 / 24 | Text, fields, list rows |
| `--t-control` | 15 / 20 semibold | Buttons |
| `--t-small` | 13 / 16 | Notes |
| `--t-label` | 12 / 16 semibold | Navigation, zone labels, counts |

Sentence case everywhere.

## Colour

Roles, each with a dark and a light value; the device's setting picks. `bg` is the room, `mat` the playing surface, `panel` anything raised, `raised` controls and groups. `accent` marks the main action, the current choice, focus and drop targets. `danger` is for what can't be undone.

Player colours are set in `server.js`: gold `#f2b134`, violet `#b39dfa`, coral `#ff8b78`, lime `#a5d65c`. They're the same in both themes and carry dark text.

## Components

- **Button** (`.btn`): 44px capsule. One `primary` per decision.
- **Segments**: pick one of two to four.
- **List**: rows of related actions, 48px tall.
- **Box**: asks for a decision or explains a consequence.
- **Life token**: see principle 3. `dot` is the same sign without a number.
- **Panel**: every menu, form and pile. Starts with `sheetHead(title)`: title left, one closing button right, always in view.
- **Corners**: 8 for fields and pictures, 16 for areas, 22 for controls.

## Accessibility

- Text is at least 4.5:1, field outlines and focus at least 3:1, text on player colours at least 7:1.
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

Look at 320 × 568, 390 × 844, 844 × 390, 744 × 1133, 820 × 1180, 1180 × 820 and 1440 × 900, in light and dark, then at 200% text. Nothing should overlap, clip or scroll sideways.
