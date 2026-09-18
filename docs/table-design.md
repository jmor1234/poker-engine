# Table Layer Design

Sits on the engine, still pure: no I/O, no timers, no clock. It owns what the engine deliberately does not: the sitting. Buy-in, cash-out, top-up, the button, bot re-buys, and turning each finished hand into a record.

## What fundamentally matters

1. Money conservation across the sitting: bankroll + hero stack changes only by the hero's hand results.
2. The hero's chips are never touched mid-hand; every bankroll movement happens between hands.
3. Every finished hand becomes a record that carries everything the product spec calls non-retrofittable: table, session, hand index, setup, seed, events.

## Fixed decisions

- The bankroll is not owned here. The account layer owns it and passes its own authoritative value in (never a client-supplied one); every function that moves money checks affordability against it and returns a `bankrollDelta` in cents, negative for money leaving the bankroll.
- Amounts are validated as positive integers at entry. Requests past the table maximum throw; nothing is clamped.
- A session is six seats: hero (seat 0) plus five bots, fixed for the whole sitting. The hero id is the user id; the store relies on `setup.seats[0].playerId` to scope ownership. Nobody joins or leaves mid-session, so the button rotates by seat index and that is correct. Ids are validated distinct at join.
- Session values are immutable. Every operation returns a new session and leaves its input untouched.
- `finishHand` applies each seat's hand delta (final stack minus the setup's starting stack) to the session rather than overwriting stacks. A top-up applied mid-hand to the session value therefore survives instead of being silently destroyed, and conservation is asserted at the table level.
- Every hand is stamped with `handId = sessionId#handIndex` in its setup (an opaque field the engine preserves in the `handStarted` event). `finishHand` requires the state's `handId` to equal the session's next one, so a stale or foreign state cannot be applied to a session that has moved on, by construction rather than by comparing fields that recur. A caller that keeps a pre-hand session copy can apply the same state to it again; the record's `handId` is the idempotency key the persistence layer uses to reject that. `sessionId` uniqueness is the account layer's precondition. Refill size and button rotation are taken from the setup that actually played, never from session fields. `finishHand` also asserts seat count and identity, that no seat started with more than the session holds, and that every resulting stack is a non-negative integer.
- Busted bots are refilled to the table maximum at hand end, and the refills are returned so the caller can log them. Bot chips are not an economy; bust-only refill keeps bot stacks varying across a session, which is the session's texture.
- A busted hero cannot start the next hand; `startNextHand` throws with a message that says to add chips or leave.
- One seed per hand, supplied to `startNextHand`, used only to shuffle, and carried in the setup so the record's seed is the one that actually shuffled. It is debugging metadata, and like the live `HandState`'s deck and hole cards it must be stripped before any state reaches a player. Replay is event-driven: the record's events contain every card dealt and every action, so a hand is replayed by rebuilding the deck prefix from the events and re-applying the actions. Bot rng belongs to the caller.
- The ladder stores blinds only. Buy-in bounds are derived (60 and 150 big blinds); the test transcribes the spec's dollar figures to cents by hand as the independent oracle.

## Layout

```
src/ladder.ts   TableConfig, the eight tables, buyInRange
src/table.ts    Session, SessionSummary, join, addChips, leave, startNextHand, finishHand, replay
test/ladder.test.ts, test/table.test.ts
```

## Model

- `TableConfig`: `{ id, name, smallBlind, bigBlind }`, cents. `buyInRange(table) -> { min, max }`.
- `Session`: `{ sessionId, table, seats: SeatSetup[], button, handsPlayed, moves, invested, won, lost }`. `invested` is the buy-in plus every top-up; `won` and `lost` count hands where the hero's stack delta for the hand was positive or negative (a zero delta counts as neither). No hand state inside; a hand in progress is a `HandState` the caller holds.
- `join(table, sessionId, heroId, botIds, buyIn, bankroll) -> { session, bankrollDelta }`.
- `addChips(session, amount, bankroll) -> { session, bankrollDelta }`: stack + amount must not exceed the max; from zero it must reach the min.
- `leave(session) -> { bankrollDelta, key, summary }`: `bankrollDelta` is the whole hero stack; `summary` is a `SessionSummary`. The caller discards the session.
- `SessionSummary`: `{ tableName, hands, won, lost, net }`, where `net` is the hero stack minus `invested`.
- `startNextHand(session, seed) -> HandState`.
- `finishHand(session, state) -> { session, record, refills }`.
- `resume(table, sessionId, heroId, botIds, buyIn, adds, records) -> Session`.
- `SessionHandRecord`: `{ tableId, sessionId, handIndex, setup, seed, events, savedAt? }`. `savedAt` (epoch ms) is set by the store on save; absent on a record saved before the field existed and on a record this layer builds.
- `replay(record) -> HandState`: rebuilds the used deck prefix from the events (the unused tail is arbitrary, which is what proves the record is sufficient), deals, re-applies the recorded actions. Used by tests as the oracle and by the product for review.

### Resuming a sitting

`resume` rebuilds a sitting from what a caller already stores: the join, the top-ups posted since, and the hands saved. It starts from `join(...).session`, seats the hero with `sum(adds)`, adds that same sum to `invested`, and sets `moves` to `adds.length`, then folds the records in order through the same post-hand step `finishHand` uses (each seat's delta against the setup that played, busted bots refilled to that setup's table maximum, button and hand count advanced, `won` or `lost` incremented from the hero's delta), so a resumed session and a session carried in memory across the same hands are the same value, tally included. The records must be exactly this session's contiguous `0..n-1`: a record naming another session or table, a position that is not its `handIndex`, a `setup.handId` that is not `sessionId#index`, or events without a `handComplete` are all refused rather than folded into a stack. A top-up is additive whatever hand it landed before, so seating them all up front is right, and `advance`'s existing guard (a seat cannot start a hand with more than the session holds) becomes the consistency check for free: a record reflecting more chips than the adds fund throws. `currentSession` validates the top-up keys before they get here.

The in-hand loop (apply hero actions, decide and apply bot actions, wait on think time) belongs to the client. This layer has no loop because a loop would need to wait on the hero.

## Testing

- ladder: the eight rows against the spec table in `../overview.md`, dollar figures converted to cents by hand.
- table: buy-in bounds inclusive at both ends, affordability, positive-integer validation, distinct ids, top-up to exactly the max allowed and past it thrown, add-from-zero must reach the min, leave returns the full stack, input sessions unchanged by every operation, setup mismatch thrown, zero-stack start thrown, refills returned and conserved, button advances by one per hand, hero bankroll + stack across a sitting equals the sum of the hero's deltas read from `handComplete` events, and `replay(record)` reproduces the record's events exactly.
- resume: over hands actually played, the fold of the records equals every session `finishHand` produced step by step (including a bot bust and refill, and the button wrapping past seat 5), and a foreign, gapped, swapped or mislabelled record list is refused. With top-ups: taken before the first hand, mid-sitting and after the last, and as a re-buy from a bust, the fold equals the live session and `moves` equals the count; records the adds do not fund are refused. A top-up applied mid-hand is folded into the result rather than lost, which is the bound on the client's between-hands rule.

## Tournaments

A sit-and-go (`docs/tournament-design.md` is the source of truth for the design) is the same `Session`, branched on `session.table.sng` in the same functions rather than a parallel type:

- `setupFor` takes blinds from `blindsAt(session.table, session.handsPlayed)` instead of the table's own fixed blinds; a cash table's `blindsAt` just returns them.
- `advance` skips the refill block entirely for a tournament (no refill would manufacture chips) and instead removes every bot seat that ended the hand at zero; the hero's seat is never removed, so it stays at index 0 whatever else leaves. The button moves to the next remaining seat after the seat that held it, walking the order the hand was played in and matching by player id, since a removal shifts every index after it (`nextButton`); this replaces the cash table's `(button + 1) % SEATS` wrap outright rather than composing with it.
- `over(session)` is `"won"` when the hero is the only seat left, `"out"` when the hero's stack is zero (checked first, so a hand that busts the hero and every remaining bot at once reads `"out"`), else `undefined`; always `undefined` for a cash sitting. `startNextHand` refuses when `over` is truthy.
- `placement(session)` is the seat count: 1 when won, and otherwise one more than the bots still holding chips, because a bust seat is removed the moment it happens, so the count needs no separate case for a bust, a forfeit, or a simultaneous bust with a bot.
- `addChips` refuses a tournament sitting outright: no top-up, no re-buy.
- `leave` pays the pool (six buy-ins) when `over(session) === "won"`, else nothing, tournament or not; `SessionSummary` gains `placement` and `prize`, both `undefined` on a cash summary. Leaving before the end is therefore a forfeit paid and placed exactly as a bust would be.
- `resume` needs no change of its own: it folds records through the same `advance`, which already branches on `session.table.sng`.
- `buyInRange` of a tournament table is `{ min: table.sng.buyIn, max: table.sng.buyIn }`, so `join`'s bounds check and the bots' starting stack (today's `buyInRange(table).max`) both land on the fixed buy-in with no separate code path.

## Out of scope

Bot cast selection per tier, personality tuning, daily bonus, welcome gift, accounts, storage. All are one layer up or later.
