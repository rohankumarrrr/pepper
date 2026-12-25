# Working on Pepper

Notes for anyone changing the code, people and coding agents alike. [README.md](README.md) covers running it, and [DESIGN.md](DESIGN.md) covers the interface. Read DESIGN.md before any UI work.

## Where things are

| Folder | What it holds |
|---|---|
| `core/` | The money models: budget, bills, forecast, cash flow, decisions, taxes, investments. Plain functions, shared by the pages and the server |
| `app/`, `ui/` | The pages. No framework: `app/hub.js` is the shell, `app/pages/` has one file a page, `ui/kit.js` and `ui/blocks.js` are shared |
| `api/` | The server's routes, write tools, MCP server, stores and the demo's made-up data |
| `importers/` | Turning Plaid and SimpleFIN rows into Pepper's documents and series |
| `worker/` | The Cloudflare Worker, its two Durable Objects (`Live` for open pages, `Brain` for bank checks and MCP), and the start, build and deploy scripts |
| `demo/` | The public demo: the same app, with the server running in the browser tab |

## Before you open a pull request

- Run `npm test` in a git clone, since two tests read the list of files from git. It needs no keys and no network.
- After a UI change, look at it in `npm run demo:open`, at 1280 px and 390 px wide. CI does too: `tests/browser/` visits every page at both widths and fails on an error, an empty page, or text that overlaps or runs off its card.
- Never commit anyone's real data. Tests and the demo use made-up people, accounts and amounts.

## Rules, and what holds them

A mistake that happened twice gets a check that fails on it, at the highest level that works: the code's structure, then a check whose error names the fix, then a test. When you add a check, add its row. When a mistake can no longer happen, drop its row.

| Rule | What holds it |
|---|---|
| A figure shown in two places has one owner in `core/` or `api/`, and every page and the MCP server read it from there | `tests/one-owner.test.js`. Add a row to its `OWNED` list when you give a figure an owner |
| Figures on one screen that name the same thing agree | `tests/figures.test.js`, `tests/pages-budget.test.js`, `tests/pages-home.test.js` |
| What the ⌘K menu shows for a thing is what that thing's page shows, and demo mode never shows real searches | `tests/menu.test.js` |
| Code carries no comments: say it in a name, a type, a test or the commit message. A license header, a tool directive with its reason, or a one-line `External: <System>` note may stay | `tests/no-comments.test.js` |
| The app is one document, with its styles and scripts inline, so a sign-in can't leave it half-loaded | `worker/hub.mjs` refuses to build otherwise |
| No two pages style the same class, and cards side by side end at the same height | `tests/page-styles.test.js` |
| On a phone the page never scrolls: `#main` does. Scroll with `UI.scrollTop()` and `UI.scrollTo(y)` | `tests/shell.test.js` |
| Colours, type and surfaces come from the tokens in `ui/pepper.css` | `tests/design.test.js` |
| A save or a pull with a malformed field is refused, names the field, and writes nothing | `tests/shapes.test.js` |
| A Refresh or an answer on To file is never lost, whatever a pull is doing | `tests/pulls.test.js` replays them in hundreds of orders |
| Stored bank data that can't be read is never taken for none. A pull stops before it asks a bank, changes nothing and says which data it is, because Plaid never sends old charges again (`api/brain.js` took a piece that didn't parse for an empty one, and the next save deleted it) | `loadPlaid` reads every piece of Plaid's store or throws, and hands back the only `save` there is, which can drop a year it read and nothing else. `SF.stored` does the same for what SimpleFIN sent. `tests/unreadable-store.test.js` cuts off, empties and replaces each piece, compares everything stored before and after, and then compares the next good pull with one on data that never broke. It also cuts a SimpleFIN reconnect short, which used to start that history over |
| A pull that fails part-way loses no charge: what Plaid sent and Pepper's place in Plaid's list are saved together or not at all | `tests/failed-pull.test.js` fails a pull at each of its writes in turn |
| A read that failed is never taken for an empty document, and a save over a document that keeps a version names the version it changed | `tests/unread-saves.test.js` fails each read in several ways, in every store |
| Two documents that belong together are saved together or not at all | `tests/save-together.test.js` breaks either write in every store |
| An open page shows what a fresh load would, whatever messages were lost, late or repeated, and saves nothing from data it hasn't caught up on. A redraw waits while someone is in a field | `D1Store.write` moves the version pages compare, and `tests/helpers/d1-sqlite.js` refuses a write of a document or a row that doesn't. `app/sync.js` keeps what a page holds, and only `draw` in `app/hub.js` rebuilds it. `tests/hub-sync.test.js`, `tests/live-pages.test.js`, `tests/live-edits.test.js`, `tests/live-walk.test.js` and `tests/live-pull.test.js` compare an open page with a fresh load after random changes, a broken connection, edits and failed pulls |
| Figures Pepper hasn't been able to read from any of its Plaid banks for two hours say so, and since when, on every page and in the MCP server's `freshness` and `alerts`, whether pulls stopped, fail, or run while every bank refuses. A failed try never counts as a read, a pull that found nothing new isn't old, and with nothing connected there is nothing to be old. An error that only says Plaid doesn't offer something for a bank isn't a refusal | `Overview.figuresAge` owns it, from the last time any of them was read, which `pullDone` (`api/handlers.js`) carries through failed tries as `goodAt`. When a page's own clock says two hours but it last heard from the server over a minute ago, it asks first and says "Checking…" or "Can't check now", never "Up to date". `tests/old-figures.test.js` runs the real Worker, its pull, the pages and the MCP server with the last good pull 1, 3, 12 and 48 hours old, wakes a laptop, cuts the internet, leaves the demo open, and disconnects the last bank with and without SimpleFIN. One bank refusing while another answers isn't covered: nothing says its figures are old, though a bank that needs a new sign-in is flagged |
| A load that began before a change never replaces it, and a second change made while the first is being sent waits for it | `tests/stale-saves.test.js`, `tests/quick-edits.test.js` |
| A save of the tax inputs changes only the fields that were changed, on the document as it's stored now | `tests/tax-saves.test.js` |
| An edit to a simulation keeps everything its form didn't change, exactly as it was stored | `tests/edit-simulation.test.js`, `tests/edit-simulation-form.test.js`, `tests/edit-simulation-overlap.test.js` |
| Building the state simulates a job only through the years its simulation shows, and one whose last year is over is marked as failed while the rest still builds | `tests/build-years.test.js` counts the years taxed |
| A simulation that can't be worked out breaks its own page alone. Every other page and answer reads as it did, Home names the broken one, and it can still be opened and edited | `core/state.js` marks a simulation that fails, or that `Decision.validate` refuses, with its `error`, and never hands out figures from one: `modelOf` for a job, `flowModel` for a cash flow, and `firstFlow` for the one the Cash flow page draws. `tests/broken-simulation.test.js` breaks a job offer, a cash flow and the one the plan follows, eight ways, opens every page and asks the MCP server everything |
| An agent's changes, undone newest first, put each document back | `tests/undo.test.js` |
| A simulation never moves because the date did. Until its job starts it starts from the plan's forecast, in the job's own year too. From then on it keeps the balances recorded the evening before, with the accounts open that evening, and never falls back to the ones typed in | `Forecast.forDecision` (`core/forecast.js`) opens on the Dec 31 before the first start and takes months already gone from what was recorded. `tests/simulations-new-year.test.js` runs the demo on Dec 31, on Jan 1 and 7, around the day a job starts and after the New Year that follows. "Where you start" on the dashboard says which balances an option keeps, and when one of them is old or missing |
| Money that comes in, a pending charge and an envelope each count once, an envelope that runs into the next month too | `tests/plan-board.test.js`, `tests/pages-home.test.js`, `tests/planned-sale.test.js`, `tests/simulations-new-year.test.js` |
| Money from a brokerage sale chosen in a cash-flow simulation counts once from the day the bank's balance holds it: in cash for good, and off the brokerage only while the brokerage still shows it. No stored balance, transaction or opening is rewritten. Whatever isn't certain keeps the figure it had, and a note says the money may be counted twice | `tests/chosen-sale.test.js` takes away each condition in turn, and `tests/chosen-sale-orders.test.js` runs every order of the sale, its posting and the brokerage catching up, both on the small household in `tests/helpers/household.js`. `PepperState.settleSale` (`core/state.js`) owns when it applies, what comes off and the note; `Budget.analyze` puts it in the period's cash |
| Pay that comes in two checks counts once while only the first is in, on every page and in every model | `tests/half-received-pay.test.js`. `Budget.stillToCome` and `Budget.checksToCome` own what's still to come |
| Each tax return stands alone: its own planned event, refund or amount owed, and reminder, so what one agency owes you never hides what another is owed. A refund that has landed, and tax that has been paid, are in the balances alone, and one deposit or payment settles only its own return | `tests/tax-returns.test.js`, `tests/tax-money.test.js`. `Tax.returns` owns what each return comes to, `Overview.taxMoney` and `Overview.taxMoved` own whether each has moved, and `Tax.applyLedgerEvents` keeps what was saved on an event when the estimate moves. A plan that still has the one combined refund is split once, even by two pages opened together, and the README says how to read the plan it replaced |
| An amount or a date set by hand on a tax refund or payment stays when the estimate moves, wherever it was typed and whatever is saved after it. A typed 0 counts nothing and stays like any other amount, and an emptied box is nothing typed. It goes back to the estimate when one is a refund and the other money owed, once the estimate has come to $0, or with Use the estimate on Taxes. A payment the bank shows counts toward the money set aside for it, on whatever day of that budget period it posts | `Events.typeAmount` is how Budget, the MCP server and a job offer's dashboard set an amount, and `Events.windowOf` owns the days an event's money can move on. `tests/tax-event-edits.test.js` types in all three places, fails a save, and pays through a real pull |
| A card in credit is never shown or counted as money owed, and never hides what another card owes | `tests/card-in-credit.test.js`. `Overview.cardsView` owns what each card owes and its credit |
| An overdue bill keeps its later dates everywhere it's listed, and its missed day is listed once | `tests/overdue-bills.test.js`. `Overview.upcoming` owns the list |
| A savings account SimpleFIN can't read keeps its last balance, an older balance never replaces a newer one, and an account it no longer lists says why it stopped counting | `tests/simplefin.test.js` |
| Each account's latest balance costs a few rows read, however long the history, and every store gives the same one | `tests/latest-balances.test.js` counts the rows Cloudflare's own D1 reads. `seriesQuery`'s `latest` in `api/stores/d1.js` walks back from the newest day |
| Typing in the ⌘K menu works no model out again, and an alert in the open menu still changes at the next letter once its data has | `tests/menu.test.js`. `pageCtx` in `app/hub.js` keeps the alerts and their cash-flow run only while everything in `S` is the same |
| A job is taxed, priced and named where it is, and its sign-on is withheld at that state's rate | `tests/another-city.test.js`, `tests/cashflow.test.js` |
| A tax rule that doesn't cover someone says so instead of guessing | `tests/tax-states.test.js` |
| A new Pepper with no data draws every page and says what to do next | `tests/pages-setup.test.js`, `tests/onboarding.test.js` and `tests/browser/first-run.mjs` |
| The demo runs from static files, reaches no network, and keeps its edits in the tab | `tests/demo-site.test.js` and `tests/browser/demo.mjs` |
| A deploy never carries `DEV`, and only the owner's Access sign-in for this app gets in. With `accessTeam` or `accessAud` missing, nobody does | `tests/deploy-config.test.js`, `tests/sign-in.test.js` |
| A saved bank is never lost to another change: connecting or disconnecting a bank is refused, before Plaid is asked, when the saved access or the list of banks can't be read; connects and disconnects take turns, and a pull waits for them (`oneAtATime` and `settled` in `api/connections.js`) | `tests/connections.test.js`, and `tests/onboarding.test.js` for a changed Plaid secret |
| A display can't look better than the state behind it: a failed check isn't a green dot, and over is "over", not "$0 under" | Judgment call |
| Money lands in the month it's paid. Don't spread a yearly or one-off amount across months | Judgment call |

## Taxes

`core/tax.js` holds every rate, with its source in the tests or the page that cites it. When a new year's figures come out, add the year to `RETURN_RULES` and `TAX` together, and work one return by hand in `tests/tax.test.js`.
