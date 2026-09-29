# Engine Design

Pure TypeScript package. Game state in, legal actions and events out. No rendering, no I/O, no timers. This is both the build plan and the reference a cold reader uses to find their way around.

## What fundamentally matters

1. Poker correctness: hand evaluation, action legality, betting rounds, side pots, blinds, button. Textbook NLHE, no house variations.
2. Determinism: same setup + seed + actions = same event log, byte for byte.
3. Complete event log: a finished hand is fully described by its record.
4. Bots as configs over one decision function, seeing only what a player at the table could see.

## Fixed decisions

- Money is integer cents in plain `number`. Asserted at the boundary (chips entering a hand) and at the one division site (pot split). Chip conservation is asserted inside the engine at hand end, on every path.
- 6-max table; 2 to 6 seats dealt in, every listed seat with chips. The product always seats 6, so two-handed play only arises when a table is folded down to its last two players. Re-buys (bot or hero) are table-level operations between hands, outside the engine. The engine takes a setup and returns a completed hand; conservation holds over that hand unconditionally.
- Hand start requires at least 2 seats with chips; it throws otherwise.
- Heads-up (exactly two seats) reverses the blind order: the button posts the small blind and the other seat posts the big blind, and the button acts first preflop. On every later street the non-button seat acts first, same as the button acting last in every other hand. Nothing else about the reducer changes: `findNextActor` and the postflop `nextSeat(state, state.button, ...)` already produce this order once the blinds are assigned correctly, so `dealHand` carries a single branch on seat count for who posts which blind. Three or more seats keep the standard order (first seat left of the button posts small, next posts big, first-to-act is the seat after the big blind preflop and the first active seat left of the button on later streets).
- Min-raise = size of the last full raise (big blind at the start of a street). A short all-in raises `currentBet` but not `minRaiseIncrement`, and does not reopen action for anyone who has already acted this street. Whether a raise reopens action is measured from the last full raise level, so successive short all-ins that together reach a full raise do reopen action (TDA rule 42). The next minimum increment is the size of the reopening raise over the current bet, never less than the previous increment.
- RNG is injected (`Rng` with `next()` in [0,1) and `int(n)`). `seededRng` is mulberry32 with a 32-bit seed: fine for play chips, tests, and replay; anything with real stakes would inject a CSPRNG-backed `Rng`. A test greps `src/` for `Math.random`, `Date`, `performance.now`, `crypto` and fails on any hit.
- Events carry every seat's hole cards. Hiding bot cards is the presentation layer's job. This makes the event log self-sufficient for replay and review.
- `HandRecord = { setup, seed, events }` is the engine-level record; the table layer (`docs/table-design.md`) extends it with table, session, and hand index and produces it per finished hand. Events are canonical. The seed lets a test regenerate the hand and compare logs; production never reconstructs from the seed.
- Bot think time (`thinkMs`) is a field on the action event, drawn from the injected RNG. Bot timing profiles and tilt are a later tuning pass; the field exists now so the event shape does not change.

## Layout

```
src/
  rng.ts        Rng interface, mulberry32, shuffle
  cards.ts      Card = int 0..51, rank/suit helpers, deck
  evaluate.ts   best 5 of 7 by enumerating the 21 combos; returns a comparable packed rank, category(rank) names it
  types.ts      Setup, HandState, Seat, Action, Event, HandRecord, PlayerView
  rules.ts      legalActions(state): the sole authority on what the actor may do
  pots.ts       build pots from committed amounts, award to winners, odd cent to first seat left of button
  reducer.ts    startHand(setup, rng), dealHand(setup, deck), apply(state, action): the only mutation path
  view.ts       playerView(state, seat): the redacted view handed to bots, including each seat's count of bets this hand
  bots/
    *           one brain, nine knobs, fifty-four regulars: decide(profile, view, rng, reads),
                profiles, the casts, moods and reads. docs/bots-design.md is the source of truth
  index.ts      public API
test/           one file per module (reducer and view are covered through scenarios, properties, and bots), plus helpers
```

## Model

- `Setup`: blinds, button, seats, plus two opaque fields the engine preserves in `handStarted` and otherwise ignores: `handId` (the table layer binds a hand to its sitting) and `seed`.
- `Card`: integer 0..51, `rank(c)` 2..14, `suit(c)` 0..3.
- `Seat`: `{ index, playerId, stack, streetCommitted, handCommitted, status: active | folded | allIn, holeCards }`.
- `HandState`: seats, button, blinds, street, board, deck, toAct, currentBet, minRaiseIncrement, lastFullRaiseTo, acted (seat-indexed boolean array), actionCount, plus the event log so far. `currentBet` and `lastFullRaiseTo` are cached because the short all-in rule makes them not derivable from committed amounts alone.
- `Action`: `fold | check | call | bet(to) | raise(to)`. Amounts are totals-to, never deltas.
- `Event`: `handStarted(setup)`, `blindPosted`, `holeCardsDealt` (all seats), `action` (seat, action, amount, thinkMs?), `streetDealt` (board cards), `uncalledReturned` (seat, amount), `showdown` (revealed hands with ranks), `potAwarded` (pot index, seat, amount), `handComplete` (final stacks).

## Reducer

`startHand(setup, rng)` posts blinds, deals, and returns the state at the first decision point. `apply(state, action)` validates the action by membership in `legalActions(state)` (throws on anything else, never clamps), applies it, then auto-advances: closes the street when every live non-all-in player has acted and matched, deals the next street, runs out the board when no more action is possible, builds and awards pots at hand end on both the fold-out and showdown paths. It returns the next state; the caller loops until `state.street === "complete"`. The button and seat identity across hands belong to the table layer, which builds the next setup. A cap on actions per hand, derived from chips and blinds (with an absolute ceiling) so no legal hand can reach it, converts an infinite loop into a thrown error. The error carries no state: a HandState holds every seat's cards.

Replay is rendering the event log. Nothing re-runs.

## Pots

Uncalled bet portions return to the bettor before pot construction and are logged, so the event log alone reproduces every stack change. Seat status is normalized at hand end (an all-in seat that ends with chips is `active` again); the event log is the authority for who was all-in. Pots are layered from `handCommitted`; each is awarded to the best eligible hand(s), split evenly, odd cent to the first eligible seat left of the button. Folding is legal even with no bet pending (textbook), so folders can have committed more than the last player standing; that dead money joins the highest contested layer. Invariants asserted in code at hand end: sum of awards equals sum of pots, no folded seat receives chips, every final stack is a non-negative integer, total chips conserved. Integrality at the split follows from floor plus integer remainder.

## Bots

`PlayerView` holds only: own hole cards, board, street, public seat data (stack, committed, status), button, big blind, pot, current bet, each seat's count of bets and raises this hand, legal actions. No deck, no other hole cards. It is only produced for the seat to act; the caller is responsible for handing it to that seat's owner. The live `HandState` and its event log hold every seat's cards, so the presentation layer must redact before showing state to a player.

This phase ships a random bot (uniform over legal actions, biased toward all-in and min-raise to exercise side pots) and the baseline bot. A profile is five knobs in `[0, 1]`: `looseness` (range width), `aggression` (raise rather than call), `bluff` (bet a weak hand when checked to), `stickiness` (how little the price of a call moves the bar) and `pace` (speed, and tanking on close decisions). The brain itself, the bar it decides against, the stack cap and every constant behind them live in `docs/bots-design.md`. The bots also carry their own fast evaluator, `src/bots/evaluate-fast.ts`, which takes five to seven cards, because grading a hand against a range costs thousands of evaluations a decision; it is oracled bit-for-bit against `evaluate`, which stays the engine's and settles every real pot.

## Testing

Each module's tests land in the same commit as the module, written first so expected values are not back-derived.

- evaluate: enumerate all 2,598,960 five-card hands and assert exactly 7,462 distinct ranks (published constant), plus constructed fixtures per category (wheel, steel wheel, kicker ties, board-plays ties).
- rules: a named test for every bound, including both halves of the short all-in rule (seats that acted are locked, seats that have not keep their raise) and aggregation of successive short all-ins.
- pots: hand-authored side pot scenarios with per-winner expected payouts, including uncalled overbet refund, fold-out, and odd-cent split.
- scenarios: 6 to 10 scripted hands asserting final stacks and the load-bearing events, not byte-equal logs.
- properties: thousands of seeded random-bot hands asserting the pot invariants, that no illegal action is ever accepted, termination, and that regenerating from `{ setup, seed, actions }` reproduces the log exactly.

## Out of scope

Persistence, UI, timers, sessions, bankroll. Any storage seam is designed when persistence is built. Note for then: everything crossing that seam is untrusted client output; bankroll deltas must be recomputed server-side from the submitted events.
