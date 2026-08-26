# Status

Last updated at commit `3ed9861` (2026-08-26). Update this file whenever an increment lands.

## Where we are

Everything below the UI exists, composes, and is verified: engine, table, account, store (memory and Supabase Postgres), and the play loop. 147 tests green, 25 of them against the live database. No one has played a hand yet.

The risk has moved. It was "is the poker correct?" and the answer is yes. It is now "is this a game anyone wants to play?" and only a hand on a screen can answer that.

## What is proven

- Engine: textbook NLHE. Evaluator verified against the published 7,462 five-card classes. Min-raise, short all-in (including aggregation, TDA 42), side pots, dead money, odd cents. 3,000 seeded random hands regenerate byte for byte. `docs/engine-design.md`.
- Table: buy-in bounds from the spec ladder, delta-applied hand results, hand bound to session and index by `handId`, event-driven replay. `docs/table-design.md`.
- Account: one applier for every bankroll change, monotonic UTC-day bonus, safe-integer money and time. `docs/account-design.md`.
- Store: version compare-and-set, idempotency keys per entry, same-key-different-entry refused, hand saves keyed and divergence-checked (canonical JSON, so jsonb reordering compares equal). Contract suite runs unchanged on memory and Postgres. `docs/store-design.md`, `docs/postgres-store-design.md`.
- Postgres: plain SQL (no ORM), CHECK constraints, RLS enabled with no policies, TLS verified against the pinned Supabase CA, test truncation guarded by a marker table. Direct host is IPv6-only; the session pooler URL is the URL.
- Play: `openAccount`, `claimBonus`, `sitDown`, `topUp`, `leaveTable`, `settleHand`. Retries cannot post twice; a closed sitting cannot be funded; a replay cannot synthesize a stack except the one safe case (untouched join). `docs/play-design.md`.

## Decisions worth knowing before touching anything

- The client is trusted for a sitting's outcome (stack on leave, hand results). v1 posture: play chips, one user, no adversary. The record shape allows server-side recomputation later.
- One client per sitting. Two devices on one open session is not a v1 scenario.
- The client supplies the clock (`now`) and seeds. Bounding the clock server-side is later hardening.
- Drizzle is not used; the overview names it, but three tables and eight queries do not justify it. Adding it later is mechanical.
- The runtime connects as the DB owner role; RLS protects only against the Data API. A least-privilege role is a deployment task.
- The client never holds the sitting. `currentSession` rebuilds it from the ledger's `join` entry and the saved hand records on every action, so a lost response, a refresh, or a crash costs nothing.

## Spec gaps (overview.md vs code)

- Section 5, bots as characters: unbuilt. The baseline bot has two knobs (`looseness`, `aggression`) and a crude strength table. No timing profiles, no tilt, no cast of 64, no art. The event shape already carries `thinkMs` so the client can wait on it.
- Section 6, the table experience: no UI at all.
- Section 7.3, review surface: the store reads (`handsBySession`, `handsByBot`) exist; no screens.
- Section 8, accounts: no auth. `userId` is a plain argument; it must come from an authenticated server session, never a request body.

## Next increment

The thinnest playable app: sign in, sit at the Kitchen Table, play hands against five baseline bots, leave. No lobby polish, no review screens, no cast. Its purpose is to put a person at a table so pace and feel can be judged, and so bot tuning has something to be judged against.

Shape, to be designed in `docs/app-design.md` and assessed before code: Next.js; Supabase Auth issues the `userId`; server routes own `PostgresStore` (from `src/db`, never in the browser bundle) and call `src/play.ts`; the browser runs the engine for the hand in progress and calls `apply` for both hero and bot actions, waiting on each bot's `thinkMs`; the table screen per section 6 of the overview, minimal.

After the first hand is played and felt: bot characters (timing, tilt, cast, profiles that agree with their blurbs), then lobby, session review with replay, per-bot pages.

## Practicalities

- `.env.local` (gitignored) has `DATABASE_URL` and `TEST_DATABASE_URL`, both the session-mode pooler URL of the one Supabase project `poker-engine` (us-west-2). That project is development-only and holds no user data; production will be a separate project whose URL never goes in `TEST_DATABASE_URL`.
- `certs/supabase-ca.crt` is Supabase's public root CA, committed on purpose.
- Chrome on this machine cannot complete file downloads through automation; the user does those by hand.
