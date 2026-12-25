# Pepper's design system

Read this before any UI work. `ui/pepper.css` is the system, `app/pages/ui.js` holds the pieces every page draws with, and `tests/design.test.js` checks the standing rules.

Every figure comes from its owner in `core/`. To see each page with something in it, run `npm run demo:open`.

## What it is

A quiet dark layout with glass only for what floats, set in Avenir Next. It carries Pepper's own ideas, and each stays in plain sight:

- **Left to spend today**, first on Home and on Budget.
- **Budget periods** with a cash goal, re-plans, a per-line daily pace, and **Where the number comes from**.
- **Plans**: trips, projects and envelopes, whose parts move Idea → Guess → Picked → Booked → Paid, with options compared side by side.
- **Cash flow ahead**: checking and savings day by day, with the low point.
- **Simulations**: job offers compared, and paths through a short stretch.
- **Card statements**, **points and credits**, **taxes**, and **agents** that file charges and propose changes.

## The window

- The sidebar is 232px, flush on the chrome (`--chrome`). Its order, which `app/index.html` holds: Home, Transactions (to-file count, violet), Budget, Bills, Plans, Cash flow, Accounts, Investments, Simulations, Taxes, a divider, Activity (waiting count, rose), Settings. The foot is the person's initial and name, a status dot and the sync state. Pressing it refreshes.
- No page has children in the sidebar. A page that holds a set gives it a switcher of its own: periods on Budget, plans on Plans. Simulations has a glass panel instead: Simulations in the sidebar opens it beside the link (on a phone, the tab bar's Simulations opens it above the bar), and the one you pick opens full width. The page draws no list of its own, and bare `#simulations` opens the panel over the first simulation.
- The page is one panel (`--canvas`, 15px corners) inset 8px. Its top bar holds the title (24/32 bold), one line beside it, the page's actions, and the glass **Search or ask** pill.
- On a phone (900px and under) the sidebar goes. A floating glass tab bar holds Home, Transactions, Budget, Plans and More, and More lists the rest. Titles are 34/41 bold, rows 60px, figures 16px.
- Each page answers to a second address too: `#overview` → `#home`, `#networth` → `#accounts`, `#profile` → `#settings`, `#planned/<id>` → `#plans/<id>`. `#budget/<id>`, `#taxes` and `#sim/<id>` keep their addresses (`MOVED` in `app/hub.js`).

## Glass and actions

1. Glass (`.glass`, `.gpanel`) is only for what floats over content: the Search or ask pill, segmented switchers, menus, popovers, tooltips, the side panel and sheets, the phone's tab bar, a slider's thumb. Never a card of data, never a row.
2. An action lives where its decision is made. Home lists what needs you, each row a link with a chevron to the page where you decide. No sliders, button groups or Apply buttons on Home.
3. An inline action only when one tap is the whole decision: keeping Pepper's guess for a charge (✓), ticking a plan's part booked.
4. Slide to confirm only for what can't be undone: deleting a plan, marking taxes filed. Pepper never moves money, so nothing about money slides.
5. One filled button (`.btn.pri`) per view: the next step.
6. The lens (`.lens`, or `aria-pressed`/`aria-current`/`aria-selected` inside `.seg`) marks where you are within a set.

## Words

- One line per row. A long name ends in an ellipsis. Amounts never wrap, sit right-aligned and use tabular figures.
- A sentence on a card stays under about 70 characters. Anything longer goes behind a fold or an ⓘ.
- Each figure appears once per screen. Say over and under in words: "$35 ahead of pace", "$20 under".
- No capitals for labels. Weight ranks. No disclaimers.
- `UI.money`, `UI.fig` (grey cents), `UI.signed` and the date helpers in `app/pages/ui.js` are the one way to write a figure or a date. A minus is the real minus sign.

## Type: Avenir Next

The face is `--font`: Avenir Next, then Avenir, then the system's. No web font loads.

| Role | Class | Size / line, weight |
|---|---|---|
| Hero figure, one per page | `.figx` | 56/60, 700 |
| Large figure | `.figl` | 32/38, 700 |
| Medium figure | `.figm` | 20/26, 600 |
| Page title | `.top h1` | 24/32, 700 |
| Card title | `.ch h2` | 15/22, 600 |
| Row name | `.name` | 14/20, 500 |
| Body | | 14/20, 400 |
| Second line, label | `.sub`, `.lbl` | 12/16 |

Cents sit in `.c`, grey. Figures are always tabular.

## Colour

| Role | Value | Token |
|---|---|---|
| Chrome (sidebar, window) | `#0A080D` | `--chrome` |
| Page panel | `#0C0A10` | `--canvas` |
| Card, its edge | `#141218`, `#221E2B` | `--card`, `--card-edge` |
| Raised control, hover | `#1B1723`, `#262030` | `--raised`, `--hover` |
| Selected | `#1E1830` | `--sel` |
| Words | white, `#E7E4EC`, `#A09AAD`, `#837D90` | `--ink-hi`, `--ink`, `--ink-2`, `--ink-3` |
| Accent, primary button, accent words | `#8A6CFF`, `#7458E8`, `#B9A6FF` | `--acc`, `--acc-btn`, `--acc-ink` |
| Good, warning, error, info | `#7FE3C4`, `#F3E6A8`, `#FF7A9A`, `#7FD6FF` | `--good`, `--warn`, `--bad`, `--info` |
| Rim, for lines only | `#45CFFF` → `#805CFF` → `#FF4FB8` | `--rim` |
| Pepper's orchid (the mark's light) | `#B777BB`, glint `#E2A8E5` | `--orchid`, `--orchid-glint` |

- **No orange anywhere, warnings included.** `tests/design.test.js` fails on any orange in a stylesheet.
- The rim is only for lines, meters, chart strokes and the underline of an open tab.
- A category's hue is `--c-<key>` (Rent `#8FA8FF`, Restaurants `#FF8FB0`, Groceries `#7FE3C4`, and the rest in `ui/pepper.css`). Its icon is a 32px `.circ`: the hue at 16% behind the glyph in the hue (`UI.circ`).
- Page stylesheets use tokens only. The test fails on a hex colour in `app/pages/*.css`.
- The app is dark only.

## Shape and space

Corners: the panel 15px, a card 18px (22px on a phone), a control 10px, a sheet or panel 22px. Segmented controls, pills and badges are capsules. The page's side gutter is 32px, 16px on a phone. Cards are 16px apart.

## Components

All in `ui/pepper.css`, drawn through `app/pages/ui.js` where a helper exists.

- **Card** (`.card`, `UI.card`): a title row (`.ch`) with a count and a quiet link on the right (`.more`). `.lit` lights the page's focal card from below.
- **Row** (`.row`, `UI.row`): icon circle, a name and a second line, an amount on the right, a chevron when the row is a link.
- **Merchant logo** (`UI.circ` with a logo): takes the icon's place as a tile with 28% corners, showing the whole logo edge to edge. A logo that's mostly see-through sits on a white plate so a dark mark shows on a dark row (`UI.logoIn` decides when it loads).
- **Buttons** (`.btn`): `.pri` (one per view), `.out`, `.txt`, `.dng`, `.sm`, `.ic`. **Check** (`.chk`) for a one-tap decision.
- **Pill** (`.pill`, `.sug` for Pepper's guess), **badge** (`.badge` with a tone), **count** (`.count`, `.v` for violet).
- **Segmented control** (`.seg.glass`) with the lens on the chosen one. **Tabs** (`.tabs`) underlined with the rim.
- **Fields** (`.field`, `.drop select`, `.srch`), **switch** (`.sw` with `aria-checked`).
- **Meter** (`.meter`, `UI.meter`): cyan → violet on plan, violet → pink past it, a white tick where the plan has you.
- **Side panel** (`.panel.gpanel`): glass, 380px, from the right; a bottom sheet on a phone. It's modal: a scrim, and the page inert behind it.
- **Charts** (`UI.line`, `UI.chart`): hairline grids, the rim on the main stroke, a dashed plan.
- **Card you can drag** (`app/drag.js`, `CardDrag.attach`): it lifts off the page and follows the pointer, the column under it lights violet, and a dashed gap shows where it lands. A mouse lifts it by moving, a finger by holding. Give every drag a way to do the same with buttons.
- **Undo toast** (`.toast.gpanel`): glass, at the bottom, for a change made in one motion: what changed, what it did to the total, and Undo. It stays ten seconds, and longer while the pointer or focus is on it.
- **Empty state** (`.empty`, `UI.empty`): a dashed card, one bold line and one plain one.

## Behaviour that stays

- Cards on one row are the same height. Nothing jumps on load, and no scrollbar moves content.
- Everything clickable is a real focusable control. Hover readouts have a focus equivalent.
- Motion is short (`--t-fast`, `--t-mid` on `--ease`) and off under reduced motion.
- Demo mode masks everything with made-up data, and `tests/demo.test.js` stays green.

## Don't

- Don't use orange, or any warm warning colour except the pale yellow.
- Don't put glass on content.
- Don't tint a card's body or wash it in a gradient.
- Don't use pill tabs. Tabs are underlined text.
- Don't mix category hues with status colours.
- Don't write a figure, a date or a colour by hand. Use `app/pages/ui.js` and the tokens.
