# Tournament design: the sit-and-go

Asked for by the user 2026-09-18: a table where running out of chips means leaving, and the last one with chips takes all the money. This is a single-table sit-and-go. Status: increments 1 and 2 built; the study and the screen pending.

## What matters

1. A tournament is a sitting. It reuses the session, the ledger, the records, the resume, the store and the screen, and differs from a cash sitting in exactly four table-layer facts: blinds rise by level, nobody refills, a busted seat is removed, and it ends.
2. Money is at most two ledger entries: the buy-in when the player sits, and on leaving either the whole pool (six buy-ins) or nothing. The bankroll never moves by a partial stack. Chips at the table are tournament chips and never touch the bankroll except through the prize.
3. Nothing in the bot brain changes. Rising blinds reach the bots as a shrinking effective stack in big blinds, which the shove rule and the short-stack exemption from the cap already answer to. Whether that plays a sensible late tournament is measured before shipping, not assumed.

## The tables

`LADDER` gains a second list, `TOURNAMENTS`, of `TableConfig` values with an `sng` field: `{ buyIn: Cents, handsPerLevel: 10, castOf: tableId }`. `smallBlind` and `bigBlind` on the config are level one. `tableById(id)` in `src/ladder.ts` searches both lists and is the one lookup the sit action and `currentSession` use (today each does `LADDER.find` itself). The cast is keyed by cash table id, so `botsAt` in the app draws from `table.sng?.castOf ?? table.id`; without that a tournament table could seat no bot. Three to start, each borrowing a cash room's cast (the draw by session id applies as in the cash rooms):

| Table | Buy-in | Level one | Cast |
|---|---|---|---|
| Sit & Go, the Grind | $600 | $3 / $6 | The Grind |
| Sit & Go, the Vault | $3,000 | $15 / $30 | The Vault |
| Sit & Go, the Nosebleeds | $15,000 | $75 / $150 | Nosebleeds (five of twelve) |

Every seat starts with the buy-in as its stack, one hundred big blinds at level one. The pool is six buy-ins. `buyInRange` of a tournament table is `{ min: buyIn, max: buyIn }`, so the existing lobby and sit flow need no new inputs.

Blind levels: the big blind at level `k` (zero-based) is level one's big blind times `LEVELS[k]`, with `LEVELS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32]` and the last held once the list ends; the small blind is half the big blind. Level one's big blind is `buyIn / 100`, so every level's blinds are whole cents for the three buy-ins above. A level lasts `handsPerLevel` hands of the sitting, counted by `handsPlayed`. Six hundred big blinds on the table at level one are twenty-five at level ten, so a tournament that runs to the end is on the order of a hundred hands.

## The table layer

`src/table.ts`, in the same functions, branching on `session.table.sng`:

- `setupFor`: blinds from the level, not the table config; seats are the session's seats, which shrink.
- `advance` after a hand: no refill (today's refill block and its `MAX_BUY_IN_BB` sizing are skipped outright, or a bot bust at level five would be refilled with manufactured chips). Bot seats at zero are removed; the hero's seat is never removed, so the hero stays at index 0 whatever else leaves (storage and the screen rely on `HERO_SEAT = 0`). The button moves to the next remaining seat after the seat that held it, by player id, since indexes shift; today's line is `(setup.button + 1) % SEATS` with `SEATS` the constant six, and the tournament branch replaces it rather than wrapping it. The guard that the setup's seats match the session's compares player ids. `advance` takes the session (it has the table and the hand count), and `finishHand` and `resume` call the same function, so the live sitting and the resumed one cannot diverge.
- The end: `over(session)` is `"won"` when the hero is the only seat left with chips, `"out"` when the hero's stack is zero, else `undefined`. `startNextHand` refuses an over sitting. `placement(session)`: 1 when won; when out, one more than the number of bot seats still holding chips after the hand that bust the hero.
- `addChips` refuses a tournament sitting: no top-up, no re-buy.
- `leave`: for a tournament the bankroll delta is the pool (six buy-ins) when won, else zero; the `SessionSummary` gains `placement` and `prize`. Leaving before the end is a forfeit: zero, placement as if bust now. The ledger key is `<sid>:leave` as today, so a repeated leave is the same keyed no-op.
- `resume` folds the records with the same `advance`, so a resumed tournament is the same value as one carried in memory, seats removed and levels advanced alike. `currentSession` looks the join's `tableId` up in `LADDER` and `TOURNAMENTS` both.
- Hero busts end the tournament for the hero; the bots' remaining hands are never played. Winner-take-all makes that exact: the hero's prize is decided the moment the hero is out.

Simultaneous busts on one hand (the hero and a bot both at zero): placement counts only bots still holding chips, so the hero is placed above every bot that bust with him. Good enough for a play-chip game; recorded here so nobody reopens it.

## The engine

`validateSetup` allows two seats (`n < 2` is the error). Heads-up: the button posts the small blind and acts first preflop; postflop the button acts last. Today's generic order gives the button the big blind and first action to the other seat, which is backwards. One branch in `dealHand` for `n === 2`, with hand-authored tests for the blind posts and the acting order on every street, and a conservation check. Nothing else in the reducer assumes a seat count.

## The play layer and the store

`sitDown` with a tournament table posts the buy-in as today (the join entry's `tableId` names the tournament). `settleHand` and `saveHand` are unchanged: a tournament hand is a hand. `leaveTable` posts the prize or zero through `applyTableMove` with the `<sid>:leave` key. The store does not change; `tallies` and the History pages read tournament hands like any others (a won tournament shows its hands' deltas and a `cashOut` of the pool). The store contract suite does not change.

## The screen

- Lobby: a second group under the ladder, "Sit & Go", three cards with buy-in and prize, the same lock rule (bankroll at least the buy-in). The ladder's render pairs `GROUPS` and `CHIP_COLOURS` to eight tables two per group, so the tournament cards are their own small block, not a fifth entry in that pairing.
- Table header: the blinds read the current level's blinds and, for a tournament, `Level 3` under them.
- No Refill pill on a tournament sitting.
- When the sitting is over, the action bar shows `You won the tournament, $X` or `Out in Nth place` and the deal effect's gate checks `over(session)` beside `busted`, so no hand is dealt (a one-seat setup would throw and the screen would show an error, not the win); Leave is the way out and posts the prize or zero.
- Leave before the end is a forfeit: the pill reads `Leave` and on first press becomes `Forfeit? Press again`, reverting after a few seconds. A press mid-hand still waits for the hand's settle as today.
- The summary screen after leaving shows placement and prize in place of the cash tally's net; hands played stays.
- Copy hand and Copy session work unchanged.

## The study

`scripts/sng-study.ts`: a hero profile (solid, station, maniac, and the scripted patterns) plays whole tournaments against a table's cast through the table layer itself (`join`, `startNextHand`, `finishHand`, `over`), 200 tournaments per hero per table (a tournament is one result, so this is the sample), and prints the hero's win rate against the one-in-six baseline, mean placement, hands per tournament, and how often a tournament ends by blinds alone (a seat bust without ever being all in by choice). The bots are acceptable when a tournament reliably ends, a solid hero wins more than one in six, a station and a maniac win less, and no room ends most tournaments with the bots blinded out. Anything else is a finding for the brain, decided then, oracle first.

## Increments, each its own commit

1. Engine: heads-up hands.
2. Ladder and table layer: the tournament tables, the sitting's four differences, the end, placement and prize, resume; `addChips` refused; play layer's lookup. Tests: hand-authored sittings through bust, win, forfeit and resume, money counted as ledger entries.
3. The study and its harness; run it; fold any finding.
4. The screen, walked by a person.

Docs kept in the same commits: this file, `docs/table-design.md`, `docs/engine-design.md`, `docs/play-design.md`, `docs/lobby-design.md`, `docs/app-design.md`, `docs/status.md`.

## Not doing

No payouts below first (the ask is winner-take-all). No multi-table, no re-entry, no late registration, no timed levels (hands, not minutes: the sitting has no clock). No bot-only play after the hero is out. No new bot behaviour unless the study finds a hole.

## Risk

High on the money path (a prize is a cash-out the session stack does not justify, so its amount comes from the table config, never the client) and on the engine (heads-up order). Standard elsewhere.
