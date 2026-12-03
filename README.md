# Bot-Ladder Poker

No Limit Hold'em against AI characters, in the browser. Cash tables and sit-and-go tournaments, play chips only.

**Play it: [bot-ladder-poker.vercel.app](https://bot-ladder-poker.vercel.app).** One click, no sign-up. You play as a guest and can save the account later.

| | |
|---|---|
| ![The lobby: eight rooms from micro stakes to nosebleeds](docs/screenshots/lobby.png) | ![A hand on the flop against five characters](docs/screenshots/flop.png) |
| ![Sizing a raise: a slider and four presets](docs/screenshots/sizing.png) | ![The front page](docs/screenshots/front.png) |

Designed and built by [Justin Morin](https://github.com/jmor1234).

## The game

You start with a $500 bankroll of play chips. The lobby is a ladder of eight rooms, from micro stakes to nosebleeds, and the only gate on a table is affording its buy-in. Win chips and bigger tables open up, each with a new cast of tougher opponents. Go broke and a daily bonus gets you back in, but the climb is real.

There is no XP, no unlock tree, and no multiplayer. The whole product is one loop done carefully: a correct poker engine, opponents that play like people, and an interface that stays out of the way. The full product spec is in [`overview.md`](overview.md).

## How it is built

One TypeScript package, layered so that everything below the store is pure and has no I/O. Each layer has a design doc in [`docs/`](docs/) that records its decisions.

| Layer | What it does | Code | Doc |
|---|---|---|---|
| Engine | Cards, hand evaluator, betting rules, side pots, the hand as a reducer | `src/cards.ts`, `src/evaluate.ts`, `src/rules.ts`, `src/pots.ts`, `src/reducer.ts` | [engine](docs/engine-design.md) |
| Bots | One decision function driven by nine knobs, 66 regulars across the eight rooms | `src/bots/` | [bots](docs/bots-design.md) |
| Table | The ladder, buy-ins and cash-outs, hand lifecycle, records and replay | `src/ladder.ts`, `src/table.ts` | [table](docs/table-design.md) |
| Tournament | Sit-and-go on the same table layer, with blind levels and placement | `src/table.ts` | [tournament](docs/tournament-design.md) |
| Account | Bankroll ledger, welcome gift, daily bonus | `src/account.ts` | [account](docs/account-design.md) |
| Store | One interface with an in-memory store and a Postgres store | `src/store.ts`, `src/db/` | [store](docs/store-design.md), [Postgres](docs/postgres-store-design.md) |
| Play | The loop a client runs; the sitting is rebuilt from stored state | `src/play.ts` | [play](docs/play-design.md) |
| App | Next.js with Supabase Auth and server actions: lobby and table screens | `app/` | [app](docs/app-design.md), [lobby](docs/lobby-design.md) |

## What is tested

- **Hand evaluator** is verified against all 7,462 distinct five-card hand classes.
- **Rules** cover heads-up play, minimum raises, short all-ins, side pots, dead money, and odd chips.
- **Determinism:** thousands of seeded random hands replay to the same result, so any hand can be reproduced from its seed and events.
- **Money is safe under retries.** Every bankroll change goes through one applier with idempotency keys and version checks, so a repeated request cannot post twice.
- **One contract suite runs unchanged against both stores**, in memory and on Postgres.

```bash
npm install
npm test            # everything; the Postgres suite skips unless TEST_DATABASE_URL is set
npm run typecheck
```

## Run it locally

Requires Node 22 or later.

```bash
npm install
npm run dev
```

The app needs a Supabase project for sign-in. Put `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local`, and in the project's dashboard turn Allow anonymous sign-ins on and Confirm email off ([`docs/app-design.md`](docs/app-design.md) says why).

A database is optional for trying it. With no `DATABASE_URL` the dev server keeps accounts and hands in memory and forgets them when it stops. To keep them, set `DATABASE_URL` to the project's Postgres and run `npm run db:schema:app -- --schema app`; [`docs/postgres-store-design.md`](docs/postgres-store-design.md) has the details.

To watch the bots play each other and print their stats:

```bash
npm run bots:stats
```

## Stack

TypeScript, Next.js, React, Supabase (Auth and Postgres), Vitest.

## Status

Playable end to end. Current state, known gaps against the spec, and what comes next are in [`docs/status.md`](docs/status.md).
