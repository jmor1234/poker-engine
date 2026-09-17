# App design: the thinnest playable table

## Purpose

Put a signed-in person at a table against five bots so pace and feel can be judged. Nothing here is the product's final shape; everything here is the least that lets a hand be chosen, played and felt. The ladder screen landed with the lobby increment (`docs/lobby-design.md`); no review screens.

## What matters

1. A hand on a screen, moving at the pace the engine emits, with the hero acting through the real `legalActions`.
2. Every bankroll movement is a `src/play.ts` call on the server under the authenticated user id. The browser never holds a store and never names a user.
3. Nothing new in the engine. The table and play layers gain only what the server needs to own the sitting.

## Trust posture, stated plainly

The server authenticates the user and owns the sitting; it does not verify a hand's outcome. The browser runs the hand and settles a `HandState` the server trusts. What keeps that safe is not that there is one user, since anyone can sign up now: it is play chips and no shared economy, so a forged hand or a shopped seed still cheats only its own account. What sign-up adds is volume, any number of self-made accounts each able to post hands and write rows, bounded only by Supabase's sign-up and mail rate limits and by the confirmation step. The dev project is not public. The hand record carries the seed and every event, so server-side recomputation (`replay` and compare, server-chosen seeds, server-held hole cards) can be added without changing the record shape; that is the work to do before a public deployment. It would also need the bots' own inputs, the moods and the reads, which the browser holds and never sends.

## One source of truth for the sitting

The `Session` (the hero's stack, the button, the hand count) is never stored by the client. The server rebuilds it on every action from what is already stored: the ledger names the open sitting (a `<sid>:join` entry with no `<sid>:leave`) and its buy-in; the saved hand records give the stacks after each hand, the button, and the count. `src/table.ts` gains `resume(table, sessionId, heroId, botIds, buyIn, adds, records)`: the join session advanced through the records in order, using the same post-hand step `finishHand` uses (final stacks from `handComplete`, busted bots refilled, button advanced), refusing records that are not that session's contiguous `0..n-1`. `src/play.ts` gains `currentSession(store, account, botsAt)`, which takes the table from the join entry's `tableId` and the bot ids from the first saved record, falling back to `botsAt(table)` only when no hand has been played: undefined when no sitting is open; the resumed session otherwise; an error if the ledger holds more than one open sitting (it cannot, since `sit` refuses while one is open, but the invariant is checked where it is relied on).

Consequences, all of them the point:
- A lost response is nothing. Sit again returns the sitting that opened; leave again is a keyed no-op; a settle sent twice is refused by `finishHand`'s handId check, and the client resolves it by re-reading with `open()`, which answers with the sitting the settle already advanced. A refresh re-reads the truth.
- The browser sends nothing money-shaped. `settle` takes a `HandState`; `sit` and `leave` take nothing.
- No `localStorage`, no session id minted in the browser, no recovery UI. The "session recovery deferred" residual in `docs/status.md` closes.
- A hand in progress is not stored anywhere. Refresh mid-hand abandons it; nothing was settled, so the sitting is exactly as at hand start. Leave during a hand is deferred to after that hand's settle, so an unfinished hand cannot be walked away from at its start stack.
- Two tabs of one user deal the same hand index; the second to settle is refused by `finishHand`'s handId check, and that tab re-reads with `open()`, which hands back the sitting the first tab advanced. One tab per sitting remains the stated residual.

## Shape

One package, one deploy. Next.js 16 (App Router) lives in `app/` beside `src/`. Client code imports the specific engine modules it needs (`src/reducer`, `src/rules`, `src/view`, `src/bots/*`, `src/table`, `src/rng`), never the barrel, so `play` and `store` stay out of the browser bundle. `src/db` is imported by exactly one file, `app/store.ts`, which begins with `import "server-only"` (a bundler-time guard; `src/db` itself stays plain so the vitest suites that import it are untouched) and loads the driver lazily because `next build` evaluates the page graph.

```
app/
  layout.tsx      html/body, one global stylesheet
  page.tsx        server component: signed out renders the sign-in and sign-up form; signed in, open() decides <Table> or <Lobby>
  auth.ts         server-side Supabase client from cookies; requireUserId(); signIn/signUp/signOut server actions
  store.ts        "server-only": one lazy PostgresStore over connect(DATABASE_URL, 2, <cwd>/certs/supabase-ca.crt)
  actions.ts      "use server": open, sit, addChips, leave, settle
  format.ts       dollars <-> cents for both screens, one rounding, clamped to the range that was offered; and the fixed text for an auth code from the URL
  ui.css          the one stylesheet: tokens, base elements, and every screen
  lobby/
    Lobby.tsx     "use client": the bankroll and the eight rooms, each with its buy-in
  table/
    driver.ts     pure step(): who acts next, or the bot's decision
    labels.ts     pure: a seat's last move this street for its bet pill, and a character's colour from its id
    Table.tsx     "use client": the hand loop, the screen, the action pills
```

No `proxy.ts`. Server actions run with writable cookies, so the Supabase server client refreshes the session inside the action itself; a page load after the access token expired shows the sign-in form. No browser Supabase client: sign-up, sign-in and sign-out are server actions.

### Auth

Supabase Auth, email + password: anyone can create an account, confirm it by email, and sign in. One form with two fields and two submit buttons; `signUp` and `signIn` read the fields the same way. `userId` is the Supabase user id (UUIDs pass `assertUserId`); `requireUserId()` reads it with `getClaims()`, which verifies the token signature (`getSession` would not), and throws when absent. Every action calls it first.

`signUp` calls `supabase.auth.signUp({ email, password })` with no options object, so the confirmation link goes to the project's Site URL and no user input can steer it. Two outcomes, and only two: an error whose code is neither `user_already_exists` nor `email_exists` redirects to `/?error=signup` (a weak password, a bad address, a rate limit); everything else, a fresh sign-up and an already-registered address alike, redirects to `/?notice=confirm`. Those two paths must be indistinguishable from outside or the form answers whether an address has an account. Supabase obfuscates the already-registered case itself only when both Confirm email and Confirm phone are on, so the code does not lean on it. One residual is accepted: a fresh address whose mail cannot be sent (the hourly send limit, or a recipient the default sender refuses) errors, while a registered address never sends, so an attacker who first exhausts the send budget can read existence off that difference. A play-chip game accepts that rather than telling honest users to check for mail that was never sent. Sign-in collapses every failure to one text for the same reason: `email_not_confirmed` names an address that exists, so the notice tells the user to click the link before signing in rather than the sign-in form telling them why it failed.

Confirm email on is the supported configuration and the Supabase default: a fresh sign-up has no session, and the notice is what the user needs. With it off, Supabase hands back a session for an address nobody has proved they own; `signUp` signs that session out before redirecting, so the outcome is the same notice whatever the setting, and the first sign-in then works at once because no mail was needed. The setting is the dashboard's, not code's. The confirmation link returns to the Site URL carrying a `code` the page ignores: the address is confirmed server-side by then and the user signs in with the password, which is what the notice told them. An expired or reused link returns with `error=access_denied`, which has its own fixed text. A callback route exchanging the code would sign the user in from the link itself; not built.

Nothing from Supabase's response is rendered, ever. Every redirect carries a short code and `errorText` in `app/format.ts` maps codes to fixed strings, own properties only, so `?error=__proto__` gets the fallback text. Password rules and rate limits are Supabase's; the form does not duplicate them. Sign-up gives nothing to farm: the chips are play chips, and the welcome gift is untouched by this change, still posted by a new account's first `open()`. Two first loads of a new account racing can hit a version conflict on the account's creation and show the error page once; a refresh resolves it, and the play layer is unchanged.

Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, plus the existing `DATABASE_URL`.

### Server actions (`app/actions.ts`)

Five actions, each thin: `requireUserId()`, read the account, rebuild the sitting, call one play function. Every posting gets a server `Date.now()`. The client never supplies a clock, a user, or a session.

| Action | Does | Returns |
|---|---|---|
| `open()` | `openAccount`, then `claimBonus` if `canClaimDailyBonus` (a `ConflictError` from two tabs claiming at once is swallowed by re-reading); `currentSession` | `{account, session?}` |
| `sit(tableId, buyIn)` | the open sitting if there is one, whatever table it is at; else the `LADDER` lookup, a `buyInRange` check on `buyIn` (validated, never clamped), then `sitDown` with a server-minted `randomUUID()` id and `castFor(table.id)`'s five ids | `{account, session}` |
| `addChips(sessionId, move, amount)` | refuses unless `sessionId` is the open sitting, then `topUp` with `move`; the table layer enforces the maximum and the re-buy minimum | `{account, session}` |
| `leave()` | `leaveTable` on the open sitting | `{account, summary}` |
| `settle(state)` | `settleHand` on the open sitting | `HandResult` |

Errors propagate as thrown errors and the client shows the message with a Reload that calls `open()` again.

`open()` runs during the page render; its writes are idempotent by key (welcome, `bonus:<day>`), which is what makes a GET safe to do them in.

### The five bots

Every table has its own five. `app/actions.ts` seats a new sitting with `castFor(table.id)` and passes that lookup to `currentSession` as its `botsAt`. `app/table/Table.tsx` does not look the cast up at all: it resolves the sitting's own seat ids with `memberOf` once (`session.seats.slice(1).map((s) => memberOf(s.playerId))`) and reads profiles, moods, names and blurbs off that. Beside the moods it holds the table's reads (`docs/bots-design.md` section K) in a ref of its own, reset by the same session-id effect and advanced once per settled hand. Neither ever leaves the browser: they are not money, nothing stores them, and a refresh forgets both. A resumed sitting seats whoever its records say sat, and the screen must show those faces. The app holds no bot constants of its own. `docs/bots-design.md` is the source of truth for who they are.

### Hand driver

`driver.ts` exports one pure function so the pacing logic is testable without React:

`step(state, profiles, rng, reads = {})` returns `{kind: "done"}` when `state.street === "complete"`, `{kind: "hero"}` when `state.toAct === HERO_SEAT`, else `{kind: "bot", seat, action, thinkMs}` from `decide(profile, playerView(state, seat), rng, reads)`. The reads are passed straight through; a test pins that a non-empty record changes what the bot does.

`Table.tsx` owns `{account, session, hand, error}` and starts from the server's answer to `open()`:
- Start: `startNextHand(session, seed)` with a random 32-bit seed from the browser (it throws for a busted hero; the screen shows Leave instead). One `seededRng(seed)` serves the bots for the hand.
- Loop: on `bot`, wait `thinkMs` then `apply`; on `hero`, render the pills from `playerView(state, HERO_SEAT).legal`; on `done`, show the result, call `settle(state)` once, replace `session` from the result, pause briefly, start the next hand. If `settle` fails, call `open()` once and take the sitting from its answer: a lost success answer and a real failure look the same here, and the re-read settles which it was without asking the player. Only a re-read that also fails is shown, with Reload. No retry of the settle itself.
- The hero's hole cards are read from `hand.seats[0].holeCards` (the view is only available on the hero's turn).
- Leave and Sign out are always visible; Leave is enabled whenever the hero is seated, and clicking it during a hand or its settle asks to leave after that hand instead (the button then reads "Leaving after this hand" and `settleOnce` calls `leave()` in place of dealing the next one).

### Look

One design system in one stylesheet, `app/ui.css`, imported once by `layout.tsx`. No icon font, no Tailwind, no component library: every surface is colour, radius and type. The only images are the forty character portraits in `public/faces`, 256px WebP, generated by `scripts/portraits.ts` from `art/portraits.md`, with the originals kept out of the repo in `art/faces`. Tokens live on `:root`: a near-black ground (`--bg`) with `--surface` and `--surface-2` above it, `--ink` and `--dim` for text, the felt three (`--felt`, `--felt-deep`, `--felt-rim`), `--win` green for money up and the primary action, `--leave` salmon, `--fold` red, `--gold` for the win moment, `--ring` for the acting seat, `--card` for a card face, and one colour per suit. Money is always tabular and semibold. Sizes are `clamp()`d so a 360px phone and a 1440px monitor both read.

Buttons are pills: the bare `<button>` is the quiet one and a class names any other role (`primary`, `neutral`, `danger`, `leave`, plus `action` for thumb height, `full`, `small`). Every screen is one centred column, `min(100%, 30rem)`, padded with the safe-area insets. The lobby's column widens to `44rem` from 900px of width, still two columns of rooms, so eight cards are not eight stamps on a monitor. Focus is always visible.

The table's column is the exception, and it is height-driven: a player must never scroll to find Fold. `--chrome` in `ui.css` sums everything down the column that is not the felt (padding, the 40px header, three gaps, the felt's margins, the hero row's `1.4 x --big`, the 110px action bar, and half a rem of slack), and `--col` is `min(100vw, 30rem, (100dvh - --chrome) x 5/7 + 1.8rem)`: the widest column whose felt still fits under it. Every size on the felt is then a fraction of `--felt-w` rather than of the viewport, so a column the window's height shrank takes the whole table down with it in one piece, and the hero's fan caps by `11.5vh` as well as by `24vw`. Below a 20rem floor the aspect ratio gives way instead of the column: the felt is the one flex item allowed to shrink, so it flattens and every row stays on the screen. That shrink is also what absorbs a safe-area inset, which is not in the arithmetic. Landscape is its own table, in two steps. Every landscape viewport turns the oval to 3/2 and widens the column to `48rem`, so the height still sets the column until a monitor stops binding and the cap does: 1920x1080 and 2560x1440 both get a 768px column with a 739 x 493 felt rather than a portrait strip in a sea of black. Under 520px of height, a phone held sideways, the screen turns instead of stacking: `.table-screen` becomes a two-column grid, the felt down the left at the window's full height (3/2 off the height, unless the window is too narrow to hold that beside a 16rem right column, in which case the width binds and the oval keeps its ratio), and down the right the header, the optional panels, the hero's row and the action bar. Six rows: five for the right column's five possible items and a sixth taking what is left, so the action bar rests at the bottom and that slack absorbs a panel opening. The felt spans all six, dropped 2rem so seat 3's name clears the top.

The signed-out page is that column at `22rem`: the wordmark `Bot-Ladder Poker`, one line under it, then the two fields, Sign in as the primary pill and Create account as the quiet pill beneath. The error page (the store or the rebuilt sitting refused) is the same column with the alert and Sign out.

#### The walk matrix

Every screen change is walked; these are the twelve windows the table is walked at, with the sizes the arithmetic above predicts. One rule holds at all of them: no vertical scroll and no horizontal scroll, with the header, all six seats and their pills, the hero's row and the three-pill action bar on the screen at once, and the sizing panel opening over the bottom of the screen without moving any of them, the hero's row carried up onto the sheet rather than covered by it. What each one is for:

| Window | What to look for |
|---|---|
| 360x740 | The tightest phone: a 286px column inside 360, so the table is letterboxed by about 37px a side, and the whole felt with its seats and board reads at that scale. |
| 390x844 | The reference phone: a 354px column, a 329 x 460 felt, cards and faces the size they have always been here. |
| 430x932 | Nearly full width (a 417px column of 430), which is the top of the phone range before the 30rem cap takes over. |
| 844x390 | Phone sideways: the two-column layout, a 331 x 497 felt down the left and a 311px right column holding the header (two rows if its zones do not fit on one), the hero's row with 64px cards, and the action bar; the sizing panel opens over that right column with the hero's row on it, from just above the pills to 22px off the top, covering the header while it is open, since the column cannot hold the header, that stack and the bar at once. Nothing scrolls, and seat 3's name clears the top by 6px. |
| 932x430 | The same two columns with a 372 x 557 felt and a 339px right column; check the pot and board still sit clear of the four side seats, and that the header settles on one row or two without the hero's row moving. |
| 768x1024 | Tablet upright: a 462px column and a 433 x 607 felt filling 1024 exactly, the tallest the portrait table gets before the 30rem cap. |
| 1024x768 | Tablet sideways: the landscape table at its designed size, a 588px column and a 559 x 373 felt, seats at 6/94 and 30/70. |
| 1366x768 | The laptop the bug was found on: identical to 1024x768 because the height, not the width, sets the column; Fold is on the screen with 8px to spare. |
| 1536x864 | The wider laptop: a 709px column and a 680 x 453 felt, the largest the landscape table gets before the 48rem cap. |
| 1920x1080 | A monitor is landscape, so it is the landscape table: the height rule asks for 1023px of column and the 48rem cap gives 768, a 739 x 493 felt, 910 of the 1080 used, the action bar resting at the bottom. |
| 2560x1440 | The same 768px column and 739 x 493 felt, centred in a lot of ground; check the background blobs and the centring, not the table. |
| Lobby, any width | Two columns of rooms with their group headings throughout; from 900px the column widens to 44rem and the cards grow with it. The sign-in page stays a 22rem column, vertically centred, at every one of these. |

### Screen

Per overview section 6, stripped to what communicates state. One client component; split when a second screen needs the parts. Four rows down the column: header, felt, the hero's row, the action bar.

- Header, three zones: Leave at the left as the salmon pill, which reads "Leaving after this hand" once asked for mid-hand and is disabled then and while a settle or a leave is in flight; the table name over the blinds centred (blinds in whole dollars, `whole()`, since a rung's stakes are the room's name here, not an amount being counted); at the right a small `Refill $X` pill (the addable amount, `dollars(addMax)`) and Sign out as small dim text, so no signed-in screen is a dead end.
- Refill, any time: the pill appears when the addable range is non-empty, that is when `min(max - stack, bankroll)` reaches `busted ? min : 1` cents. One tap sets a pending flag and the pill reads "Refilling after this hand", disabled, mirroring Leave; it does not open a panel and does not hold up a hand in progress. An effect posts the top-up once no hand is on the table, which is only after the last hand's settle has landed and the pause has cleared it (a hand still reading `complete` is too early: the session it would be posted against is the pre-settle one), for whatever `addMax` reads against the settled stack, calling `addChips(sessionId, moves, addMax)`; a failure is resolved by one `open()` re-read, since a stale move or session means the top-up landed. The pending flag also gates the next deal, so the refill is not raced by the hand that would otherwise deal straight away, and a busted hero, who has no hand, is refilled at once.
- Felt: a tall oval (`aspect-ratio: 5 / 7`, a rim, a soft outer shadow) with the seats placed by percent so they straddle the rim. Seats 1 and 5 low at the ends (74%), 2 and 4 above them (26%), 3 at the top (6%); the hero's seat 0 at the bottom (96%) carries only its bet pill and the dealer button, its face, stack and cards all living in the hero's row. The felt's 2.25rem top margin is what keeps seat 3's name clear of the header, and the three bands are chosen together: the upper seats' pills end above the centre block, which hangs from 38%, and the board ends above the lower seats. A landscape window gets a different table rather than a squeezed one: the oval turns to 3/2, the column widens to 48rem to hold it, the hero's row and the action bar stay under the felt, and the seats spread. Under 520px of height the rows go side by side instead, the felt in a column of its own at the full height. A percentage sits at the same place on the rim whatever the box's ratio, but the seats themselves do not shrink with the box's height, so the bands go to 30% and 70% and the sides to 6% and 94% to keep the pot and the board in a clear middle.
- Seat anatomy, top to bottom: the name (dim, ink while acting), the face, and the stack in green. For a bot seat those three are one `<button className="seat-open">` filling the seat's column, `aria-expanded` on it and an `aria-label` naming the character, so tapping the face opens that character's profile card exactly as tapping the name does and tapping again closes it. The acting ring, the FOLD tag, the dealer disc and the bet pill are untouched by that: the tag rides inside the avatar within the button, the disc and the pill stay absolute children of the seat. The face is the character's portrait, `/faces/<playerId>.webp` clipped to the round disc, over the disc and its initial: `hueOf(id)` from `app/table/labels.ts` is a string hash of the id rendered as `hsl(hue 45% 38%)`, and it is what shows while the image loads. The disc was shaped for exactly this, so the portrait cost no layout change. The acting seat's face wears a green ring. A folded seat's name and face drop to 0.4 opacity under an opaque FOLD tag across the face's lower half. The dealer button is a small white `D` on the seat's table-center side. The hero has no portrait: the row under the felt keeps the empty ring.
- Bet pill, on the seat's table-center side: a drawn gold chip and the seat's last move this street. `lastMove(events, seat)` in `labels.ts` is one scan of `hand.events`: a `streetDealt` clears what came before it, and the last `blindPosted` or `action` by that seat wins. The hand's first `blindPosted` is `SB` and the second is `BB` (the reducer posts them in that order); an `action` maps to `BET`, `RAISE`, `CALL`, `CHECK`, `FOLD`. A `BET` or a `RAISE` shows its street total, `action.to`, because that is what a poker player reads a raise as: a big blind who raises to $6 says "raise to $6", not "$5". Everything else shows the chips it put in, the event's own `amount` (the reducer writes the delta): a call shows what it called, a blind what it posted. The chip glyph is drawn only when that amount is above 0, so `CHECK` has none. `CHECK` shows no amount, and a folded seat wears its tag instead of a pill, so `FOLD` never reaches one.
- Center: the pot large with `Pot` under it, and beneath it the board as five slots always drawn, dealt cards as faces and undealt ones as dashed outlines the same size, so the board never shifts.
- Cards are drawn, not imaged: a cream face with the rank and its suit glyph at the top left and the same glyph large and faint at the lower right, in the suit's colour.
- Hero row, under the felt: the hero's disc at the left (ringed on its turn), the two hole cards centred, large and fanned, and `Your stack` over the stack at the right. It has a second home: while the sizing sheet is up it is that sheet's first child, so a player choosing an amount still has their own cards and stack in front of them. The markup is one element rendered in one of two places, so the closed screen is exactly what it was.
- Under the stack, two dim `button.text` links, `Copy hand` and `Copy session`: they write the hand history to the clipboard rather than move a chip, so `busy` never gates them. `Copy hand` writes `narrateLive` on the hand in progress (disabled when there is none); `Copy session` calls the `sessionText` server action for every saved hand of the sitting and appends the live hand's narration, if one is running, after a blank line. Either button reads `Copied` or `Copy failed` for about 1.5 seconds after the attempt, then returns to its resting label. They sit in their own row inside the same `.mine` column, sized to their text; the cards beside them are still the tallest thing in the hero row, so this changes nothing in the row's height budget.
- Action bar, on the hero's turn only: three pills filling the width, Fold (red), Check or Call with the amount (white), and Bet or Raise (green). Off the hero's turn the row holds its height so nothing below the felt moves as the hand plays. It keeps the 110px `--act-h` the felt's geometry is derived from though it now holds only its 48px of pills; the slack around them is the ground the sizing panel rises over.
- Sizing panel, on the first tap of Bet or Raise: a `--surface` sheet with a 16px top radius, taken out of the flow and anchored just above the action bar's pills, in the slack the bar's 110px budget leaves, so the felt does not reflow when it opens. The hero's row rides at the top of it and the sheet covers the lower felt beneath: at 390x844 the sheet is 300px tall with its top edge at 444, so the pot and the board, which end at 361, stay showing and what goes under are the two low seats and the hero's own place on the oval. The tightest window in the matrix, 360x740, keeps 36px of that clearance and 1024x768 keeps none, the sheet's edge meeting the board's. Then a header row, the label "Raise amount" or "Bet amount" at the left in dim small caps and the amount at the right as a `--win` outlined pill holding a `$` and the number input, so the sign is the pill's and the keypad and `cents()` clamping are still the input's; under it a range slider over the legal range, stepping by the small blind, its filled portion `--win` under a 24px `--win` thumb in a 32px hit area; under that four quiet preset pills, Min, ½ Pot, Pot and All-In, each its name over its amount, the one matching the current amount outlined in `--win` and `aria-pressed`. The Bet or Raise pill then reads "Bet $X" or "Raise to $X" and the second tap sends it. `to` is a street total and the UI shows it as such. The panel closes with every change of hand, which is also every change of turn.
- The preset arithmetic is `presets(view, smallBlind)` in `labels.ts`: Min and All-In are the ends of the legal range, Pot is `currentBet + (pot + toCall)` and ½ Pot the same with that second term halved, each rounded to the nearest small blind, half up, then clamped into the range. The one formula covers an unopened pot, where `currentBet` and `toCall` are zero and a pot bet is the pot. Two presets can read the same amount when the range clamps them together; all four still show.
- Showdown: revealed cards beside their seats from the `showdown` event, every seat but the hero's, whose cards are already large in the row under the felt and are not drawn twice. The centre shows the result in place of the pot. If the hero's net for the hand is positive it is `YOU WIN` in gold with `+$X` of that net under it in green; otherwise `resultLine`'s sentence, which names who won and with what (a chopped pot or a won side pot smaller than what the hero put in lands here, not under `YOU WIN`), and under it, if the hero lost chips, `-$X` in salmon. The net is the hero's stack on the completed state against the stack in the `handStarted` setup, since the reducer zeroes `handCommitted` at completion and the pot awarded is the gross, not the profit. `role="status"` either way. Brief pause, next hand.
- Profile card: tapping a bot's seat opens a surface card under the header, and it reads as a profile rather than as a table announcement. The portrait at 44px, the name in semibold, under it a `--dim` line `<table name> regular` from `session.table.name`, and the character's blurb as the description on its own line. Two ways to close it: a small quiet close control at the right (a real button, `aria-label="Close profile"`) and tapping the same seat again. It closes on its own when a new hand starts, keyed on the hand id and not the state object, since `hand` is a new object after every action and that would shut the card as soon as anyone acted. It also clears when the sitting ends.
- Busted hero: the action bar carries the notice (`role="status"`), reading "You are out of chips. Refill or leave.", and the header's Refill and Leave are the way out. When the bankroll cannot fund a re-buy the Refill pill is absent and the notice names the price.
- Session summary: leaving (Leave, leave after this hand, or leave while busted) shows one screen before the lobby, the net result and the hands played, won and lost. It is `leave()`'s `summary`, derived on the server from the sitting rebuilt from stored state, the same tally `advance` folds alongside the stacks, so a page refresh mid-session loses nothing. Back to the lobby is the `router.refresh()` that renders the ladder.
- History: two server components, `app/history/page.tsx` and `app/history/[sessionId]/page.tsx`, both read only, no client state, no actions. `/history` reads `career(entries, recordsBySession)` (`src/history.ts`) and shows the rooms table (sessions, hands, won, lost, net, in `LADDER` order) above the session list, newest first, each a link to its session. `/history/<sessionId>` reads `store.handsBySession` and renders every hand with `narrate(record, seatNames(record))` inside a `<pre>`, oldest at the top so the page reads as the session played. The text is `narrate`'s and the numbers are `career`'s; the screen adds no logic of its own beyond formatting a date and picking a room's name off `LADDER`. A `History` link sits in the lobby's header bar.

Every surface but the portraits is colour, radius and type: one CSS file, a handful of classes, no Tailwind, no component library. Portrait-first with a max width so it also sits on a desktop.

### Motion

Animation communicates a state change and never delays the player (overview section 6). All of it is CSS in `ui.css`, every animation runs on mount so React putting the element on the screen is the trigger, and each keyframe declares only its start, leaving the resting style as the end. Five of them, none over 300ms: `deal`, a card fading down into place over 220ms, on a board slot filling, the hero's two at the deal and a hand turned over at showdown (the hero's fan is a `--tilt` custom property the keyframe reads, so the rotation and the animation do not fight); `pop`, a bet pill scaling up over 150ms as a seat's move appears; `bump`, the pot number scaling down from 1.12 over 200ms, which is the chips gathering reduced to its signal, played by keying the pot span on its own amount so a changed pot is a new element; and `rise`, the result text over 260ms, with the won amount 120ms behind the headline (`animation-fill-mode: backwards` holds it until then). `rise` sits on the text rather than the `.result` box because the box is reused when the pot block gives way to the result and so never remounts; and `sheet`, the sizing panel rising 14px into place over 150ms, so the second tap of the pill is understood as the confirm rather than a repeat. One `@media (prefers-reduced-motion: reduce)` rule turns all five off.

### Tests

- `test/table.test.ts` gains `resume`: hand-authored sequences where the resumed session equals the session `finishHand` produced step by step (including a busted-bot refill and button wrap), and refusals for a foreign, gapped, or reordered record list.
- `test/play.test.ts` gains `currentSession`: none open, one open before any hand, one open after hands, closed after leave, and the two-open-sittings refusal.
- `test/app/driver.test.ts`: on seeded hands, `step` drives every bot turn to termination and reports `seat === state.toAct`. One fact the engine does not already prove; `thinkMs` provenance is `decide`'s own test.
- `test/app/labels.test.ts`: `lastMove` over hand-authored event arrays (the blinds by posting order, a bet, a raise, a call, a raise out of a blind reading its to-amount rather than the chips added, a check, a call then a fold, and a `streetDealt` clearing the street before it), and `hueOf` deterministic and in range. Hand-authored, not engine output: the oracle is what a person reading the hand expects the pill to say.
- `test/app/boundary.test.ts`: structural grep assertions on the boundary. No file under `app/` other than `store.ts` references `src/db` in any import form (static, type, or dynamic); every `"use server"` file's exported functions call `requireUserId`, with `signIn`/`signUp`/`signOut` the three named exceptions; no action parameter is typed `Session` or named `userId`; both action modules' exports are pinned by name, so a fourth auth action cannot slip into the exemption list; `app/auth.ts` calls `getClaims`, never `getSession`, and never names `emailRedirectTo`.
- `test/app/faces.test.ts`: every id in every `CASTS` entry has a `public/faces/<id>.webp`, and none is over 40KB. That test is what lets the seat render a portrait with no fallback.
- Existing suites unchanged and green.
- No Playwright. The check is a person walking the rendered table, part of this delivery.

### Toolchain

- Deps: `next@16`, `react`, `react-dom`, `@supabase/supabase-js`, `@supabase/ssr`, `server-only`; dev: `@types/react`, `@types/react-dom`.
- `next.config.ts`: `serverExternalPackages: ["postgres"]` so the driver is not bundled.
- `tsconfig.json`: add `"jsx": "react-jsx"` (Next rewrites `preserve` to this on every build), `"lib": ["ES2022", "DOM", "DOM.Iterable"]`, the `next` plugin, `app` in `include`. Do not include `.next/types`. Checkpoint: after `next dev` has run (it may rewrite the file), `npm run typecheck` and `npm test` pass from a clean tree, `.next/` deleted.
- Scripts: `dev`, `build`, `start`. `.gitignore`: `.next/`.
- `.env.local` gains the two public Supabase values.

### What landed

1. The Next.js toolchain: deps, config, an empty page that renders.
2. Auth, the server-only store, the four actions, the boundary test.
3. The five bots and the pure hand driver.
4. The table screen and the walk.
5. Server owns the sitting: `resume`, `currentSession`, no session in the browser.
6. Close the settle loop: one settle per completed hand keyed by handId, a settle failure resolved by re-reading, `finishHand` pinned to one source of final stacks.
7. The ladder: the join entry names its table, `resume` folds top-ups, `sit`/`addChips` take a table and an amount, and the lobby screen replaces the fixed Kitchen Table (`docs/lobby-design.md`).
8. History: the two read-only routes over `src/history.ts`'s `narrate` and `career`, linked from the lobby.

## Decisions

- The server rebuilds the sitting from stored records instead of the client holding it: one source of truth, and every lost-response and tamper path on the session disappears at once. The reconstruction is a fold over data the store already indexes; no new table.

- Auth stays despite adding the most code: overview section 8 forbids auth shortcuts that need undoing, and an env user id is one. Sign-up is email and password confirmed by email, the ordinary form, with no shortcut to undo.
- One form with two submit buttons over a mode switch: two fields, one set of markup, and no state to hold. The cost is one autocomplete hint for both paths, and it goes to `current-password` because signing in is the common path.
- Server actions over route handlers: same trust boundary, less code, typed end to end.
- The screen split is a server decision, not client state: `page.tsx` renders `<Lobby>` or `<Table>` from what `open()` answers, and each screen calls `router.refresh()` when its answer changes which of the two applies (a sit, a leave). Neither screen holds the other's data and no client state has to be handed across.
- Password sign-in over magic link: fewer steps per sign-in during tuning.
- The deck is the standard two colours: hearts and diamonds red, spades and clubs black. A four-colour deck with blue diamonds shipped first, on the argument that diamonds are the suit most often misread at phone size; the user asked for the deck a real table uses (2026-09-06), and the reference app agrees, so the rank glyph and the large faint suit on every card are what carry the read.
- No "In pot" pill at the centre. The bet pills already show the street's money seat by seat and the pot shows the total; a third number would only be a sum of the first two. It goes in if a walk finds the street's total actually missing.
- Sizing is two taps and has no always-visible strip. The strip cost the action bar half its height on every turn to serve the minority of turns that size a bet, and it offered one number field with a Max button where a player wants the pot fractions. The first tap of Bet or Raise now opens a panel with the slider and the four presets, and the pill becomes the confirm, reading the amount it will send. The reference app the table is being matched to works this way, and it is what makes the presets affordable at all. The panel is absolute rather than a fifth row so the felt does not jump when it opens, and it is closed on every change of `hand`, which is the only way the turn can change: the hero acting makes a new state, and so does every bot the loop runs before the turn comes back. A stale amount from the last turn can never be one tap from being sent.

- No fallback and no error state for a missing face. Every portrait ships with the app and a test proves each cast id has one, so a broken image is a build that should not have shipped, not a case the seat renders around. The disc behind it covers the only real gap, the frame before the image loads.

- Sign out stays reachable from every signed-in screen, including the table, or a sitting is a dead end for anyone who wants out of the account rather than out of the hand. On the table it is small dim text: reachable, and never competing with a move.

## Not in this increment

Review and replay screens, per-bot pages, settings, session stats, a hero portrait, Playwright, a second tab of the same sitting, server-verified settlement (server-dealt hands, server-chosen seeds, replay-and-compare).
