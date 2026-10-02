# Poker-Engine

No Limit Hold'em against bot characters, cash tables and sit-and-go tournaments, play chips only. Product spec: `overview.md`. Current state and next step: `docs/status.md`. Read both before doing anything.

## What this repo is

One TypeScript package, pure below the store, tested exhaustively. Layers, bottom up, each with a design doc in `docs/` that is the source of truth for its decisions:

| Layer | Files | Doc |
|---|---|---|
| Engine: cards, evaluator, rules, pots, reducer, player view | `src/cards.ts` `src/evaluate.ts` `src/rules.ts` `src/pots.ts` `src/reducer.ts` `src/view.ts` | `docs/engine-design.md` |
| Bots: one decision function, profiles and moods, the casts of all eight rooms | `src/bots/` | `docs/bots-design.md` |
| Table: ladder, session money moves, hand lifecycle, records, replay | `src/ladder.ts` `src/table.ts` | `docs/table-design.md` |
| Tournament: sit-and-go, winner-take-all, on the same table layer | `src/ladder.ts` (`TOURNAMENTS`) `src/table.ts` (the `sng` branch) | `docs/tournament-design.md` |
| Account: bankroll ledger, welcome gift, daily bonus | `src/account.ts` | `docs/account-design.md` |
| Store: interface, memory store, shared validation | `src/store.ts` | `docs/store-design.md` |
| Postgres store on Supabase | `src/db/` `scripts/apply-schema.ts` `certs/supabase-ca.crt` | `docs/postgres-store-design.md` |
| Play: the loop a client runs, the sitting rebuilt from stored state | `src/play.ts` | `docs/play-design.md` |
| History: a hand as text, the career table by room | `src/history.ts` `scripts/history.ts` | `docs/history-design.md` |
| App: Next.js, Supabase Auth, server actions, the lobby and the table | `app/` (`app/store.ts` is the only file that touches `src/db`) | `docs/app-design.md`, `docs/lobby-design.md` |

`src/index.ts` is the public barrel and never exports `src/db` (a test enforces it). Nothing under `src/` except `src/db` does I/O. Client code under `app/` imports engine modules directly, never the barrel; `test/app/boundary.test.ts` greps the boundary.

## Commands

- `npm test`: everything; the Postgres suite runs when `TEST_DATABASE_URL` is set in `.env.local`, else skips with a printed reason.
- `npm run test:db`: the Postgres suite only, fails instead of skipping.
- `npm run typecheck`.
- `npm run bots:stats [-- hands seed tableId]`: play seeded hands with a table's cast (default `kitchen`) and print per-profile VPIP, PFR, preflop all-in, showdown and tilted rates. Stacks carry between hands and a busted seat re-buys the maximum, as the table plays; every rung plays at Kitchen stakes, so a difference between rooms is the players. Harness in `test/bots/simulate.ts`. The other studies run with `node --experimental-strip-types scripts/<name>.ts`: `ladder-study` (a hero against every rung), `profile-grid` (sixty hero profiles against one rung), `climb-study` (a roll played up the ladder from the welcome gift), `pattern-study` (a scripted hero, one of four fixed patterns, against a rung as authored and against the same rung with attentiveness 0, so the gap is what the room's reads bought), `river-study` (the same, for the river-bettor pattern alone, against every rung, with the river bet's own uncalled and folded-better rates). `pressure-study` (the same, for the pressure pattern: calls every preflop raise and bets the pot on every street, with per-street folds to the bet, folded better, folds ahead of pot odds and folds for the rest of the folder's stack), `sng-study` (a hero profile or scripted pattern playing whole sit-and-go tournaments through the table layer itself, win rate against the one-in-six baseline, mean placement and hands, and how often a tournament stalls past 400 hands), `shortstack-study` (a scripted all-in hero heads-up and three-handed at short depths, the bots' call rate facing his shove against pot odds and equity, and, with the hero scripted never to raise, the bots' own open-shove and small-blind-fold-unopened rates), `variance-study` (a STATION hero so the room's bots always face a caller, each bot decision re-decided on an independent rng stream to measure decision entropy overall and by street, plus postflop bluff rate against decide.ts's VALUE_FLOOR, exact flip/bluff-raise/whim-open rates from `Decision`'s own `whim` tag, per-street folded-better rates, and a second table of each profile's hands by mood state (cold, tilt, loose gear, tight gear) with VPIP in each), `reraise-study` (a scripted `RERAISE` hero who re-raises any two cards to three times the bet preflop, against `STATION`, paired, plus every bot's preflop folds with 15%+ of its stack in by hand group, its raise rate facing one, two and three or more raises, and fold/call/raise facing a re-raise; fast, about a minute per room at 5000 hands times six seeds). `peers-study` (every member of a drawn room's pool against its own room over many draws, VPIP, PFR, showdown and BB/100 per member; read BB/100 by group and across two tags, never one member alone). `scripts/preflop-range-equity.ts` regenerates `src/bots/preflop-range-equity.ts`, rule 4's equity table. Single carrying seeds are noise; read many. These studies are slow: a carrying run with attentive reads costs on the order of 25 minutes per room at 20000 hands times 6 seeds times 4 hero and room variants (measured 2026-09-15, `river-study`), and a full grid across rooms runs for hours. Before promising a wall clock or launching a grid, time one room with one seed and scale from that; run rooms as separate processes so each stays inside a shell timeout, at most four at a time and at below-normal priority (`Start-Process -PriorityClass BelowNormal`), because the machine is the user's and eight full-priority processes made it loud; a coarse pass (a few thousand hands, two or three seeds) answers a yes or no question first and the full grid is for the record.
- `node --experimental-strip-types scripts/portraits.ts [--limit N] [id ...]`: generate the character faces still missing from `art/portraits.md`, with `OPENAI_API_KEY` in `.env.local`, writing `public/faces`.
- `npm run dev` / `npm run build` / `npm run start`: the Next.js app. `next build` and `next dev` rewrite `tsconfig.json`; revert that and delete `.next/` before committing.
- `npm run db:schema`: apply `src/db/schema.sql` to the test database's `public` schema and stamp the `test_database_marker`. `npm run db:schema:app -- --schema app` targets `DATABASE_URL` and the app's own schema, and prints host and schema first.
- `node .history-run.mjs [userId [sessionId | last [n]]]` (bundle `scripts/history.ts` first, see its header): with no arguments, lists accounts; with a `userId`, the career table then the session list; with a `sessionId`, that session's hands narrated; with `last [n]`, the last n closed sessions' hands.
- `node .hands-study-run.mjs <userIdPrefix> [after]` (bundle `scripts/hands-study.ts` first, see its header): a per-room assessment of one user's saved hands, entry and net, street bet stats, postflop folds to a hero bet on every street (folded better, fold for the rest), postflop bets faced, showdowns, the over-call pot-odds check, and bot/hero preflop re-raise stats, then the five biggest losing hands narrated. `after` is an ISO date-time or `new`; omitted, every hand.

## Rules specific to this repo

- Money is integer cents everywhere. No floats touch chip amounts.
- The engine is deterministic: injected RNG only; a test greps `src/` for `Math.random`, `Date`, `performance.now`, `crypto`.
- Every bankroll movement is a ledger entry with an idempotency key. The store decides the account it writes from stored state plus the entry; nothing a client sends sets a stored field.
- The hero is seat 0 and the hero id is the user id. Storage relies on it.
- Tests need an independent oracle: the evaluator is checked against the published 7,462 equivalence classes, pot scenarios are hand-authored, money tests count entries the store cannot derive from itself. The store contract suite (`test/store-contract.ts`) is a function of a factory and must pass unchanged against every implementation.
- `.env.local` holds `DATABASE_URL`, `TEST_DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (session-mode pooler URLs; the direct host is IPv6-only). It is gitignored. The two URLs may name the same database; the schemas are what separate them: the tests own `public` and its marker, the app owns `app`. The test suite truncates tables and refuses any connection whose `search_path` does not reach the marker table.
- Design docs are kept current with the code in the same commit. Stale text gets fixed or deleted.
- Hand history never enters a session's context raw. A narrated hand is about 250 tokens, so 200 hands is 50k and the user's history is thousands. The scripts aggregate (`hands-study`, the career table) and narration comes in by selection only: one session, the top N by result, or a filter by room, street or opponent, twenty or so hands at most. A question that needs hundreds of hands read goes to a delegate that reports the conclusion.

## Process

Follow the user's global doctrine (`~/.claude/CLAUDE.md`). In this repo that has meant: a short design doc per increment, `assess-plan` before code, tests landing with their module, `verify-impl` after (and `code-review-opus` for engine and money paths), findings triaged against live code. Every verification round on the engine, the money path and the bot brain found something real; keep doing it there. A screen change is finished only after a person walks it in the browser (`docs/status.md` records each walk). Do not re-verify the play-layer retry semantics again; they have had four rounds and the residuals are documented in `docs/play-design.md`.
