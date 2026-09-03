# App design: the thinnest playable table

## Purpose

Put a signed-in person at a table against five bots so pace and feel can be judged. Nothing here is the product's final shape; everything here is the least that lets a hand be chosen, played and felt. The ladder screen landed with the lobby increment (`docs/lobby-design.md`); no review screens, no per-table cast, no art.

## What matters

1. A hand on a screen, moving at the pace the engine emits, with the hero acting through the real `legalActions`.
2. Every bankroll movement is a `src/play.ts` call on the server under the authenticated user id. The browser never holds a store and never names a user.
3. Nothing new in the engine. The table and play layers gain only what the server needs to own the sitting.

## Trust posture, stated plainly

The server authenticates the user and owns the sitting; it does not verify a hand's outcome. The browser runs the hand and settles a `HandState` the server trusts. What keeps that safe is not that there is one user, since anyone can sign up now: it is play chips and no shared economy, so a forged hand or a shopped seed still cheats only its own account. What sign-up adds is volume, any number of self-made accounts each able to post hands and write rows, bounded only by Supabase's sign-up and mail rate limits and by the confirmation step. The dev project is not public. The hand record carries the seed and every event, so server-side recomputation (`replay` and compare, server-chosen seeds, server-held hole cards) can be added without changing the record shape; that is the work to do before a public deployment.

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
| `leave()` | `leaveTable` on the open sitting | `Account` |
| `settle(state)` | `settleHand` on the open sitting | `HandResult` |

Errors propagate as thrown errors and the client shows the message with a Reload that calls `open()` again.

`open()` runs during the page render; its writes are idempotent by key (welcome, `bonus:<day>`), which is what makes a GET safe to do them in.

### The five bots

Every table has its own five. `app/actions.ts` seats a new sitting with `castFor(table.id)` and passes that lookup to `currentSession` as its `botsAt`. `app/table/Table.tsx` does not look the cast up at all: it resolves the sitting's own seat ids with `memberOf` once (`session.seats.slice(1).map((s) => memberOf(s.playerId))`) and reads profiles, moods, names and blurbs off that. A resumed sitting seats whoever its records say sat, and the screen must show those faces. The app holds no bot constants of its own. `docs/bots-design.md` is the source of truth for who they are.

### Hand driver

`driver.ts` exports one pure function so the pacing logic is testable without React:

`step(state, profiles, rng)` returns `{kind: "done"}` when `state.street === "complete"`, `{kind: "hero"}` when `state.toAct === HERO_SEAT`, else `{kind: "bot", seat, action, thinkMs}` from `decide(profile, playerView(state, seat), rng)`.

`Table.tsx` owns `{account, session, hand, error}` and starts from the server's answer to `open()`:
- Start: `startNextHand(session, seed)` with a random 32-bit seed from the browser (it throws for a busted hero; the screen shows Leave instead). One `seededRng(seed)` serves the bots for the hand.
- Loop: on `bot`, wait `thinkMs` then `apply`; on `hero`, render the pills from `playerView(state, HERO_SEAT).legal`; on `done`, show the result, call `settle(state)` once, replace `session` from the result, pause briefly, start the next hand. If `settle` fails, call `open()` once and take the sitting from its answer: a lost success answer and a real failure look the same here, and the re-read settles which it was without asking the player. Only a re-read that also fails is shown, with Reload. No retry of the settle itself.
- The hero's hole cards are read from `hand.seats[0].holeCards` (the view is only available on the hero's turn).
- Leave and Sign out are always visible; Leave is enabled whenever the hero is seated, and clicking it during a hand or its settle asks to leave after that hand instead (the button then reads "Leaving after this hand" and `settleOnce` calls `leave()` in place of dealing the next one).

### Look

One design system in one stylesheet, `app/ui.css`, imported once by `layout.tsx`. No images, no icon font, no Tailwind, no component library: every surface is colour, radius and type. Tokens live on `:root`: a near-black ground (`--bg`) with `--surface` and `--surface-2` above it, `--ink` and `--dim` for text, the felt three (`--felt`, `--felt-deep`, `--felt-rim`), `--win` green for money up and the primary action, `--leave` salmon, `--fold` red, `--gold` for the win moment, `--ring` for the acting seat, `--card` for a card face, and one colour per suit. Money is always tabular and semibold. Sizes are `clamp()`d so a 360px phone and a 1440px monitor both read.

Buttons are pills: the bare `<button>` is the quiet one and a class names any other role (`primary`, `neutral`, `danger`, `leave`, plus `action` for thumb height, `full`, `small`). Every screen is one centred column, `min(100%, 30rem)`, padded with the safe-area insets. Focus is always visible.

The signed-out page is that column at `22rem`: the wordmark `Bot-Ladder Poker`, one line under it, then the two fields, Sign in as the primary pill and Create account as the quiet pill beneath. The error page (the store or the rebuilt sitting refused) is the same column with the alert and Sign out.

### Screen

Per overview section 6, stripped to what communicates state. One client component; split when a second screen needs the parts.

- Header: the sitting's table name and blinds (from `session.table`), bankroll, Add chips, and Leave, which reads "Leaving after this hand" once asked for mid-hand and is disabled while a settle or a leave is in flight.
- Oval felt, hero bottom-center, five bot seats around it: name, stack, street bet as a pill, dealer button, folded seats dimmed, acting seat ringed. A bot's name is a button that toggles its blurb (`aria-expanded`) in a line under the table; the line keeps its height when empty so nothing shifts, and the toggle clears when the sitting ends.
- Board and pot at center; the hero's two cards large at the bottom.
- On the hero's turn only: Fold, Check/Call (labelled with the amount), Bet/Raise with a size input clamped to the legal range and a max shortcut. `to` is a street total and the UI shows it as such.
- Showdown: revealed cards from the `showdown` event, then one line from `potAwarded` ("You win $4.90", or who won). Brief pause, next hand.
- Add chips, between hands only: the control appears when the addable range is non-empty, that is when `min(max - stack, bankroll)` reaches `busted ? min : 1` cents. It opens one number input defaulting to the top of that range and a confirm calling `addChips(sessionId, moves, cents)`; a failure is resolved by one `open()` re-read, since a stale move or session means the top-up landed. While the panel is open the next hand is held, which is what makes "between hands" a real window: the pause after a settle is otherwise followed straight by the next deal.
- Busted hero: the same Add chips control plus Leave. When the bankroll cannot fund a re-buy the control is absent and the notice names the price.

Cards are text glyphs with suit colors; no images. One CSS file, a handful of classes; no Tailwind, no component library. Portrait-first with a max width so it also sits on a desktop.

### Tests

- `test/table.test.ts` gains `resume`: hand-authored sequences where the resumed session equals the session `finishHand` produced step by step (including a busted-bot refill and button wrap), and refusals for a foreign, gapped, or reordered record list.
- `test/play.test.ts` gains `currentSession`: none open, one open before any hand, one open after hands, closed after leave, and the two-open-sittings refusal.
- `test/app/driver.test.ts`: on seeded hands, `step` drives every bot turn to termination and reports `seat === state.toAct`. One fact the engine does not already prove; `thinkMs` provenance is `decide`'s own test.
- `test/app/boundary.test.ts`: structural grep assertions on the boundary. No file under `app/` other than `store.ts` references `src/db` in any import form (static, type, or dynamic); every `"use server"` file's exported functions call `requireUserId`, with `signIn`/`signUp`/`signOut` the three named exceptions; no action parameter is typed `Session` or named `userId`; both action modules' exports are pinned by name, so a fourth auth action cannot slip into the exemption list; `app/auth.ts` calls `getClaims`, never `getSession`, and never names `emailRedirectTo`.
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

## Decisions

- The server rebuilds the sitting from stored records instead of the client holding it: one source of truth, and every lost-response and tamper path on the session disappears at once. The reconstruction is a fold over data the store already indexes; no new table.

- Auth stays despite adding the most code: overview section 8 forbids auth shortcuts that need undoing, and an env user id is one. Sign-up is email and password confirmed by email, the ordinary form, with no shortcut to undo.
- One form with two submit buttons over a mode switch: two fields, one set of markup, and no state to hold. The cost is one autocomplete hint for both paths, and it goes to `current-password` because signing in is the common path.
- Server actions over route handlers: same trust boundary, less code, typed end to end.
- The screen split is a server decision, not client state: `page.tsx` renders `<Lobby>` or `<Table>` from what `open()` answers, and each screen calls `router.refresh()` when its answer changes which of the two applies (a sit, a leave). Neither screen holds the other's data and no client state has to be handed across.
- Password sign-in over magic link: fewer steps per sign-in during tuning.

## Not in this increment

Review and replay screens, per-bot pages, settings, session stats, avatar art, Playwright, a second tab of the same sitting, server-verified settlement (server-dealt hands, server-chosen seeds, replay-and-compare).
