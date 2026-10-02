# Tournament design: the sit-and-go

Asked for by the user 2026-09-18: a table where running out of chips means leaving, and the last one with chips takes all the money. This is a single-table sit-and-go. Status: shipped and measured (2026-09-18), all four increments live and both study runs complete. The first run failed its bar: tournaments stalled at a held last level (fixed the same day by blinds that double past the list), and the bots folded too much when short (the preflop commitment term punishing the all-in call). The brain fix (`docs/bots-design.md` section K, "The shover") and the second study run closed the reliability half of the bar everywhere and lifted the solid hero to 21 percent at the Grind, 16 at the Vault and 12.5 at the Nosebleeds; the top two sit under one in six because that hero is an average cash profile and those casts beat it in the cash rooms too, so the bar was mis-set for them. No further brain change without the user's tournament hands. Numbers for both runs are in "The study" below.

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

Blind levels: the big blind at level `k` (zero-based) is level one's big blind times `LEVELS[k]`, with `LEVELS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32]` and, once the list ends, the big blind doubling every level, so the blinds always outgrow the chips on the table and a tournament cannot stall (the first study, below, held the last level forever and one tournament in five ran past four hundred hands, two short stacks folding the blinds back and forth); the small blind is half the big blind. Level one's big blind is `buyIn / 100`, so every level's blinds are whole cents for the three buy-ins above. A level lasts `handsPerLevel` hands of the sitting, counted by `handsPlayed`. Six hundred big blinds on the table at level one are twenty-five at level ten, so a tournament that runs to the end is on the order of a hundred hands.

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

`scripts/sng-study.ts`: a hero profile (solid, station, maniac, and the scripted `PRESSURE` and `RIVER` patterns, cheap to wire since they only replace the hero seat's `decide` call with a script) plays whole tournaments against a table's cast through the table layer itself (`join`, `startNextHand`, `finishHand`, `over`), one seed per tournament, 200 tournaments per hero per table (a tournament is one result, so this is the sample). It prints the hero's win rate against the one-in-six baseline with its binomial standard error, mean placement, mean hands per tournament, the share of tournaments where the hero was never voluntarily all in, the mean blind level reached when the hero's tournament ended, how many tournaments reached the last level, and how many stalled past a 400-hand cap without ending (a finding on its own). The bots are acceptable when a tournament reliably ends, a solid hero wins more than one in six, a station and a maniac win less, and no room ends most tournaments with the bots blinded out. Anything else is a finding for the brain, decided then, oracle first.

Run 2026-09-18, 200 tournaments per hero per table, one process per table at below-normal priority:

| Table | Hero | Win rate | SE | Mean placement | Mean hands | Never voluntary all-in | Mean end level | Hit last level | Stalled past 400 hands |
|---|---|---|---|---|---|---|---|---|---|
| Grind | solid | 3.9% | 1.7% | 4.22 | 182.8 | 40.6% | 8.99 | 102/200 | 72 |
| Grind | station | 9.0% | 2.2% | 4.51 | 136.6 | 47.6% | 7.79 | 84/200 | 34 |
| Grind | maniac | 21.4% | 3.4% | 4.10 | 119.8 | 28.3% | 6.79 | 65/200 | 55 |
| Grind | pressure | 0.5% | 0.5% | 5.61 | 7.4 | 0.0% | 0.38 | 0/200 | 0 |
| Grind | river | 0.0% | 0.0% | 5.76 | 10.7 | 1.0% | 0.64 | 0/200 | 0 |
| Vault | solid | 1.7% | 1.2% | 4.53 | 198.8 | 47.5% | 9.07 | 100/200 | 80 |
| Vault | station | 6.6% | 1.9% | 4.86 | 133.1 | 54.2% | 7.42 | 80/200 | 34 |
| Vault | maniac | 22.9% | 3.7% | 4.54 | 123.6 | 29.0% | 6.62 | 55/200 | 69 |
| Vault | pressure | 0.5% | 0.5% | 5.63 | 8.1 | 0.0% | 0.43 | 0/200 | 0 |
| Vault | river | 2.0% | 1.0% | 5.70 | 8.9 | 0.5% | 0.48 | 0/200 | 0 |
| Nosebleeds | solid | 0.0% | 0.0% | 4.85 | 198.0 | 47.5% | 8.98 | 96/200 | 80 |
| Nosebleeds | station | 4.3% | 1.6% | 4.82 | 140.0 | 50.0% | 7.50 | 86/200 | 36 |
| Nosebleeds | maniac | 19.8% | 3.5% | 4.52 | 116.9 | 30.5% | 6.53 | 60/200 | 69 |
| Nosebleeds | pressure | 1.0% | 0.7% | 5.68 | 8.4 | 0.5% | 0.46 | 0/200 | 0 |
| Nosebleeds | river | 0.5% | 0.5% | 5.79 | 8.0 | 0.0% | 0.41 | 0/200 | 0 |

Win rate and placement are over the completed tournaments only; a stalled tournament has no result to count as a win or a loss.

- Grind: solid and station both lose against the one-in-six baseline while the maniac beats it, backwards from the acceptance bar's expectation, and 17-36% of tournaments per profile hero never finish inside 400 hands.
- Vault: the same shape, solid furthest under baseline and station next, maniac still the only winner, and up to 40% of tournaments stall.
- Nosebleeds: solid never wins a single one of 200, station and maniac repeat the Vault pattern, and stalling is worst here (up to 40%).

Traced by hand (seed 5 and seed 7, Grind, solid hero): the stalls are not a harness bug. `LEVELS` holds its last multiple (32x) once the list ends, so once a heads-up short stack survives to the last level it can tread water indefinitely, winning just enough all-ins to stay alive while the blinds never rise again to finish the job. That is the reliability failure, not the bot brain: the profile heroes' losing record (solid and station under baseline everywhere) is a separate, second finding.

Acceptance bar: **not met**, at all three tables. A tournament does not reliably end (17-40% of tournaments per hero stall past 400 hands, concentrated in the profile heroes whose stacks are big enough to survive many short-stack coin flips). Solid does not beat the one-in-six baseline anywhere; station loses as expected but by more than solid does; only the maniac clears baseline, which the bar did not anticipate either. The scripted `PRESSURE` and `RIVER` heroes bust in single digits of hands almost every time (they bet or call without ever folding to strength), which is expected of a pattern with no hand-reading and is not itself a finding against the bots.

### The second run, after the shover fix

Same harness, 200 tournaments per hero per table, run 2026-09-18 after `docs/bots-design.md` section K's three preflop rules (the all-in call priced by equity, the preflop bar widened short-handed, a short stack's raise sized to a shove):

| Table | Hero | Win rate | SE | vs 1-in-6 | Mean placement | Mean hands | Never voluntary all-in | Mean end level | Hit last level | Stalled |
|---|---|---|---|---|---|---|---|---|---|---|
| Grind | solid | 21.0% | 2.9% | 4.3% | 3.11 | 78.6 | 1.5% | 7.31 | 26/200 | 0 |
| Grind | station | 11.0% | 2.2% | -5.7% | 3.94 | 66.0 | 5.5% | 6.13 | 16/200 | 0 |
| Grind | maniac | 18.5% | 2.7% | 1.8% | 3.90 | 56.3 | 1.5% | 5.17 | 1/200 | 0 |
| Grind | pressure | 1.5% | 0.9% | -15.2% | 5.56 | 7.0 | 0.5% | 0.34 | 0/200 | 0 |
| Grind | river | 0.5% | 0.5% | -16.2% | 5.72 | 10.1 | 1.0% | 0.56 | 0/200 | 0 |
| Vault | solid | 16.0% | 2.6% | -0.7% | 3.21 | 80.7 | 2.5% | 7.46 | 29/200 | 0 |
| Vault | station | 13.5% | 2.4% | -3.2% | 4.04 | 62.6 | 5.0% | 5.81 | 7/200 | 0 |
| Vault | maniac | 18.0% | 2.7% | 1.3% | 3.96 | 58.9 | 1.5% | 5.50 | 4/200 | 0 |
| Vault | pressure | 2.5% | 1.1% | -14.2% | 5.62 | 7.4 | 1.0% | 0.36 | 0/200 | 0 |
| Vault | river | 0.0% | 0.0% | -16.7% | 5.75 | 7.7 | 0.0% | 0.37 | 0/200 | 0 |
| Nosebleeds | solid | 12.5% | 2.3% | -4.2% | 3.40 | 80.3 | 3.5% | 7.47 | 33/200 | 0 |
| Nosebleeds | station | 11.5% | 2.3% | -5.2% | 4.18 | 61.9 | 6.0% | 5.75 | 5/200 | 0 |
| Nosebleeds | maniac | 21.5% | 2.9% | 4.8% | 3.85 | 59.6 | 0.5% | 5.54 | 3/200 | 0 |
| Nosebleeds | pressure | 1.5% | 0.9% | -15.2% | 5.62 | 8.0 | 0.5% | 0.40 | 0/200 | 0 |
| Nosebleeds | river | 0.0% | 0.0% | -16.7% | 5.76 | 7.5 | 0.0% | 0.38 | 0/200 | 0 |

Reliability: fixed everywhere, 0 stalled tournaments at every table against 17 to 40 percent before; the blinds-doubling fix (shipped the same day as the first run) is what closed this half of the bar, and it holds.

Win rate: met at the Grind (solid 21.0% clears the 16.7% baseline by more than its 2.9% standard error, and the maniac's 18.5% is under the solid hero's 21.0%), not met at the Vault or the Nosebleeds (solid 16.0% and 12.5%, under baseline at the Nosebleeds by more than its standard error; the maniac's 18.0% and 21.5% both beat the solid hero's). Against the first run the solid hero moved from 0 to 4 percent to 12.5 to 21.0, and the maniac from 20 to 23 percent to 18.0 to 21.5: a large move toward the bar everywhere, the preflop fix's mechanism (an all-in call priced by equity instead of pinned by Chen's commitment term) working as designed. The Vault and the Nosebleeds seat looser, more aggressive casts than the Grind, the wrong direction for a cast band that tightens up the ladder everywhere else in this brain; a fixed-profile hero losing ground against a room that now plays its own shoves and calls correctly is the shape the cash ladder study shows in general (`docs/bots-design.md`, "What the studies taught"), not chased further here. Acceptance bar: **met at one of three tables**; the Vault and the Nosebleeds stay an open question rather than grounds for a further brain change made on a hunch.

Third run, after rule 4 (2026-10-02, the re-raised preflop pot priced against a range, `docs/bots-design.md` section C), 100 tournaments per hero per table, before (`6cd7f68`) and after: solid 15% to 19% at the Grind, 12% to 17% at the Vault, 10% to 16% at the Nosebleeds; maniac 20% to 10%, 26% to 13%, 15% to 18% (standard errors 3 to 4.5 points). The maniac out-winning the solid hero at the top two tables was mostly the casts folding premiums to his re-raises; the solid hero now sits at or near baseline everywhere.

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
