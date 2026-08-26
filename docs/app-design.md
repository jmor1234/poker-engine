# App design: the thinnest playable table

## Purpose

Put a signed-in person at the Kitchen Table against five baseline bots so pace and feel can be judged for the first time. Nothing here is the product's final shape; everything here is the least that lets a hand be played and felt. No lobby, no review screens, no cast, no art.

## What matters

1. A hand on a screen, moving at the pace the engine emits, with the hero acting through the real `legalActions`.
2. Every bankroll movement is a `src/play.ts` call on the server under the authenticated user id. The browser never holds a store and never names a user.
3. Nothing new below the app layer. If the app needs an engine change, that is a finding, not a workaround.

## Trust posture, stated plainly

The server authenticates the user; it does not verify the sitting's outcome. The browser holds the `Session` (the hero's stack) and the `HandState` it settles, and the server trusts both, exactly as `docs/status.md` records for the play layer: play chips, one user, no shared economy, so the only person a forged stack or a shopped seed can cheat is the player. This increment is the first time that caller is a browser rather than a test, and nothing changes: the hand record carries the seed and every event, so server-side recomputation (`replay` and compare, server-chosen seeds, server-held hole cards) can be added later without changing the record shape. It is deferred, not forgotten.

## Shape

One package, one deploy. Next.js 16 (App Router) lives in `app/` beside `src/`. Client code imports the specific engine modules it needs (`src/reducer`, `src/rules`, `src/view`, `src/bots/*`, `src/table`, `src/rng`), never the barrel, so `play` and `store` stay out of the browser bundle. `src/db` is imported by exactly one file, `app/store.ts`, which begins with `import "server-only"` (a bundler-time guard; `src/db` itself stays plain so the vitest suites that import it are untouched).

```
app/
  layout.tsx      html/body, one global stylesheet
  page.tsx        server component: signed out renders the sign-in form, signed in renders <Table>
  auth.ts         server-side Supabase client from cookies; requireUserId(); signIn/signOut server actions
  store.ts        "server-only": lazy PostgresStore over connect(DATABASE_URL, 2, <cwd>/certs/supabase-ca.crt)
  actions.ts      "use server": open, sit, leave, settle
  table/
    bots.ts       the five Profile & { name } constants
    driver.ts     pure step(): who acts next, or the bot's decision
    Table.tsx     "use client": the hand loop, the screen, the action pills
    table.css
```

No `proxy.ts`. Server actions run with writable cookies, so the Supabase server client refreshes the session inside the action itself. The only cost is that a page load after the access token expired shows the sign-in form; signing in resumes the stored sitting. No browser Supabase client: sign-in and sign-out are server actions.

### Auth

Supabase Auth, email + password, sign-in only. The one account is created by hand in the Supabase dashboard; there is no sign-up form, so the welcome gift cannot be farmed. `userId` is the Supabase user id (UUIDs pass `assertUserId`); `requireUserId()` reads it with `getClaims()` and throws when absent. Every action calls it first. Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, plus the existing `DATABASE_URL`.

### Server actions (`app/actions.ts`)

Four actions, each thin: `requireUserId()`, read the account from the store, call the play function with `now = Date.now()`, return the result. The client never supplies a clock or a user. Because each action re-reads the account rather than taking the client's copy, the store's version CAS only guards the window inside one action; that is enough for one client.

| Action | Does | Returns |
|---|---|---|
| `open()` | `openAccount`, then `claimBonus` if `canClaimDailyBonus` | `Account` |
| `sit(sessionId)` | `sitDown` at `LADDER[0]` with the five bot ids and buy-in `clamp(bankroll, min, max)`; refuses when the bankroll is below the minimum | `{account, session}` |
| `leave(session)` | `leaveTable` | `Account` |
| `settle(session, state)` | `settleHand` | `HandResult` |

No top-up in this increment: a busted hero leaves, and sitting again is a new session at the clamped buy-in. Errors propagate as thrown errors and the client shows the message.

`sessionId` is `crypto.randomUUID()` in the browser (it satisfies `assertSessionId`).

### The five bots

`app/table/bots.ts`: five `Profile & { name: string }` constants, looseness and aggression spread across the range so play is visibly varied. Nothing from overview section 5 beyond that.

### Hand driver

`driver.ts` exports one pure function so the pacing logic is testable without React:

`step(state, profiles, rng)` returns `{kind: "done"}` when `state.street === "complete"`, `{kind: "hero"}` when `state.toAct === HERO_SEAT`, else `{kind: "bot", seat, action, thinkMs}` from `decide(profile, playerView(state, seat), rng)`.

`Table.tsx` owns `{account, session, hand, phase}`:
- Start: `startNextHand(session, seed)` with a random 32-bit seed from the browser (it throws for a busted hero; the screen shows Leave instead). One `seededRng(seed)` serves the bots for the hand.
- Loop: on `bot`, wait `thinkMs` then `apply`; on `hero`, render the pills from `playerView(state, HERO_SEAT).legal`; on `done`, show the result, call `settle`, replace `session`, pause briefly, start the next hand. Retry `settle` on failure with the same state: the save is keyed, so a lost response is not a lost hand.
- The hero's hole cards are read from `hand.seats[0].holeCards` (the view is only available on the hero's turn).

### Session across refresh

`Table.tsx` keeps `session` in `localStorage` under `poker:session:<userId>` between hands. A refresh mid-hand abandons that hand (nothing was settled, so the stack is exactly as at hand start) and resumes at the next hand. The stored value is cleared in exactly one place: when a `leave` sentinel exists, meaning `leave` succeeded or was refused as "already ended". Any other error leaves it in place and shows the message, because the stored session is the only record of the stack; losing it means chips orphaned at the table until reconstruction from ledger and records exists (deferred, one device per sitting as already decided).

### Screen

Per overview section 6, stripped to what communicates state. One client component; split when a second screen needs the parts.

- Header: table name and blinds, bankroll, Leave.
- Oval felt, hero bottom-center, five bot seats around it: name, stack, street bet as a pill, dealer button, folded seats dimmed, acting seat ringed.
- Board and pot at center; the hero's two cards large at the bottom.
- On the hero's turn only: Fold, Check/Call (labelled with the amount), Bet/Raise with a size input clamped to the legal range and a max shortcut. `to` is a street total and the UI shows it as such.
- Showdown: revealed cards from the `showdown` event, then one line from `potAwarded` ("You win $4.90", or who won). Brief pause, next hand.
- Busted hero: Leave.

Cards are text glyphs with suit colors; no images. One CSS file, a handful of classes; no Tailwind, no component library. Portrait-first with a max width so it also sits on a desktop.

### Tests

- `test/app/driver.test.ts`: on seeded hands, `step` drives every bot turn to termination, and each emitted `thinkMs` equals what `decide` returns for that seat and rng state. Two facts the engine does not already prove.
- `test/app/boundary.test.ts`: structural. Only `app/store.ts` imports `src/db`; `app/actions.ts` declares no parameter named `userId`; every exported action's body calls `requireUserId`. Cheap grep assertions on the one boundary that matters.
- Existing suites unchanged and green.
- No Playwright. The check is a person walking the rendered table, part of this delivery.

### Toolchain

- Deps: `next@16`, `react`, `react-dom`, `@supabase/supabase-js`, `@supabase/ssr`, `server-only`; dev: `@types/react`, `@types/react-dom`.
- `next.config.ts`: `serverExternalPackages: ["postgres"]` so the driver is not bundled.
- `tsconfig.json`: add `"jsx": "preserve"`, `"lib": ["ES2022", "DOM", "DOM.Iterable"]`, the `next` plugin, `app` in `include`. Do not include `.next/types`. Checkpoint: after `next dev` has run (it may rewrite the file), `npm run typecheck` and `npm test` pass from a clean tree, `.next/` deleted.
- Scripts: `dev`, `build`, `start`. `.gitignore`: `.next/`.
- `.env.local` gains the two public Supabase values.

### Commits

1. Toolchain: deps, config, empty page renders.
2. Auth, store, actions, boundary test.
3. Bots, driver, driver test.
4. Table screen and the walk; `docs/status.md` and `CLAUDE.md` layer table updated.

## Decisions

- Auth stays despite adding the most code: overview section 8 forbids auth shortcuts that need undoing, and an env user id is one. It is trimmed to sign-in only.
- Server actions over route handlers: same trust boundary, less code, typed end to end.
- Fixed table, clamped buy-in, no top-up: choice is lobby work; leave-then-sit already covers the busted case.
- `localStorage` for the session: the play layer's one-client-per-sitting residual already assumes one device; this makes the assumption useful.
- Password sign-in over magic link: fewer steps per sign-in during tuning.

## Not in this increment

Lobby and ladder, top-up, bot characters and timing profiles, review and replay screens, per-bot pages, settings, session stats, avatar art, Playwright, multi-device recovery, server-verified settlement (server-dealt hands, server-chosen seeds, replay-and-compare).
