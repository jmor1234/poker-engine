# Lobby design: the ladder is the game

## Purpose

Overview section 2 is a progression: a bankroll, a ladder of eight always-open tables, and the tension of putting a real share of the roll on the next rung. Everything built so far serves that loop and none of it closes it: one table, one buy-in, a bankroll number with nowhere to take it. This increment closes the loop. The rungs then have to differ (bots per table) and that is the increment after, designed in `docs/bots-design.md`; here every table seats the same five regulars, stated plainly so nobody mistakes the plumbing for the product.

Two commits. The first makes the server able to name the table and resume a topped-up sitting (storage, table, play, actions, tests); the second is the screen and the walk. Verification runs on the first alone: it is the money path.

## What matters

1. Choosing a table and a buy-in, topping up, re-buying after a bust, and leaving all move money through the existing ledger with the existing keys. No new kind of entry, no new invariant.
2. The server still owns the sitting: it must be able to name the table and the stack from stored state alone. Before this increment it could not name the table (`currentSession` took it from the caller) and refused a topped-up sitting.
3. The lobby is the ladder. Eight cards, one tap, the affordable ones live. Progress is where you stand on it.

## Storage: the join entry names the table

`LedgerEntry` gains `tableId?: string`. `applyTableMove` takes an optional `tableId` and sets it when given; `sitDown` is the one caller that passes it (`table.id`). No placement rule beyond that: the field is not a money invariant, and the guards that matter are the ones that keep it honest through the store:

- `copyEntry` copies it and `assertSameEntry` compares it, so a replayed join key naming a different table is a reused key and throws (today `sitDown`'s replay branch would otherwise hand back a session at the caller's table while the ledger says another).
- Postgres: `ledger.table_id text`, added with `add column if not exists`; the insert, `entries()` and the applied-key select all carry it; `LedgerRow` and `toEntry` map it.
- The shared validation accepts an optional non-empty string and refuses anything else.
- Contract cases with `toEqual` on the exact entry shape (the existing cases use `objectContaining` and would pass with the field dropped): a join round-trips with `tableId`, a non-join comes back without one, and re-posting a join key with a different `tableId` throws.

Rows written before this column exist only in the app schema, and every one of them was at the Kitchen Table, because `app/actions.ts` has only ever sat at `LADDER[0]`. The schema script backfills them once, `update ledger set table_id = 'kitchen' where table_id is null and key like '%:join'`, which is a no-op on every later run. The data is made true rather than the code guessing, so `currentSession` can refuse a join with no table id or an unknown one outright.

Order of operations for the walk: `npm run db:schema:app -- --schema app` first, then the new code. The column is additive, so the old code keeps working against it, which is what makes the order safe rather than merely conventional.

`currentSession(store, account, botIds)` drops its `table` parameter: the open join entry's `tableId` is looked up in `LADDER`.

## Table: `resume` folds the top-ups

`resume(table, sessionId, heroId, botIds, buyIn, adds, records)`: seat the session, add `sum(adds)` to the hero's stack, set `moves = adds.length`, then fold the records exactly as today. That is the whole change. A top-up is additive whatever hand it landed before, so seeding the hero with all of them and folding the hands' deltas gives the right stack, and `advance`'s existing guard (a record whose starting stack exceeds what the session holds is refused) becomes the consistency check for free: a record reflecting more chips than the ledger funded throws. Nothing new is checked and nothing existing is relaxed; the guard's comment already says a session stack can only grow between hands.

`currentSession` collects the `<sid>:add:<n>` entries in the order `entries()` returns (version order), validates them strictly since they are keys the client's session value once influenced: exact prefix, suffix matching `/^(0|[1-9][0-9]*)$/`, kind `buyIn`, a negative safe-integer amount, and the set of `n` exactly `0..k-1`. Amounts pass as `-entry.amount`, like the buy-in. Anything else throws. The array is passed rather than a sum because the count is a key input and the validation needs the indexes; `resume` uses only its length and sum.

Residual, stated: "top-ups happen between hands" is a client rule. The server cannot see a hand in flight, and a top-up landing mid-hand is bounded: no bankroll leaks, the hand simply plays against a stack that grew, and `advance` folds it. One table-layer test pins that bound so a refactor cannot turn it into a leak silently.

## Server actions

| Action | Does |
|---|---|
| `open()` | as today; the session it returns carries its table |
| `sit(tableId, buyIn)` | the open sitting if there is one (whatever table it is at); else `LADDER` lookup, `buyInRange` check, `sitDown` with the table id |
| `addChips(sessionId, move, amount)` | refuses unless `sessionId` is the open sitting; `topUp` with `move`; `addChips` in the table layer already enforces the max and the re-buy minimum |
| `leave()`, `settle(state)` | as today, table from the ledger |

`addChips` is the one action whose key the caller helps derive, and that is deliberate: the top-up key is `<sid>:add:<move>`, so taking both from the caller means a retry after a lost response asks for the same key rather than the next one. Through the action the retry never reaches the store: the sitting is rebuilt from the ledger, its `moves` is already one ahead, and `topUp` refuses the stale move before any write; the client answers by re-reading, exactly as `settle` does. (A caller holding its own session value, as the play tests do, gets the store's dedup and an `AlreadyAppliedError` instead; both are the same outcome, one posting.) Neither input can name anything the caller does not already hold: a `sessionId` that is not the open sitting and a `move` that is not the next one are both refused before any write.

`sit` validates and never clamps: the client chooses inside the range it is shown, and a value outside it is an error, not a correction. `test/app/boundary.test.ts` pins the action inventory; it changes in the same commit to `open, sit, addChips, leave, settle`. The shape rules it keeps are the real invariants: no parameter typed `Session`, none named `userId`, every action calls `requireUserId`.

Two sittings cannot open at once: two `sitDown` calls at two tables against the same account version produce one join entry and a `ConflictError` for the loser, and the play tests say so. The `>1 open sittings` throw stays; if it ever fires the operator closes the extra sitting by hand in the ledger, which is the honest answer for an invariant the code keeps.

## Screen

`page.tsx` renders `<Lobby>` when there is no sitting and `<Table>` when there is; they share nothing but the server actions.

**Lobby** (`app/lobby/Lobby.tsx`): the bankroll big under its label, a `History` link and Sign out at the right, then the ladder as eight room cards in two columns, Kitchen Table first. A group heading precedes each pair, overview section 4's four names in a `GROUPS` constant indexed by `Math.floor(i / 2)` over `LADDER`'s order; the chip colour of each room is a `CHIP_COLOURS` entry (a colour and its rim) at the same position, drawn as a striped-rim chip half clipped by the card's right edge, level with the blinds: grey-white at the Kitchen through to black with a gold rim at Nosebleeds. Both are keyed by position, not by table id, because `LADDER` is a fixed list of eight. The card carries the room name small, the blinds big, and the buy-in range under them; both are printed by `whole()`, which drops the cents from a whole-dollar amount, because at phone width the ".00" is only the width that makes a two-column card wrap. The bankroll and the Sit button stay on `dollars()`: those are exact amounts.

A card the roll can afford ends in a **Join** pill; one it cannot ends in a disabled **Locked** pill with the price line reading its minimum instead of the range. The locked card's disc dims and its text does not: a room out of reach must still read as a destination. Tapping Join expands that card in place, spanning both columns so the buy-in row has room: a number input clamped to `[min, min(max, bankroll)]`, defaulting to the top of that range, and Sit. Join reads **Close** while open, and carries `aria-expanded`. One tap to join stays true for the default. The lobby holds no sitting: a successful `sit` calls `router.refresh()` and the server-rendered page answers with the table, so the only client state is which card is open and what is typed in it.

Under the ladder, a `Sit & Go` heading and three cards, one per `TOURNAMENTS` entry, reuse the room card's classes: the name, `Buy-in $X`, `Winner takes $6X` (six buy-ins, winner-take-all), the same lock rule as the rooms (bankroll at least the buy-in) and the same disabled Locked pill. The buy-in is fixed, so Join calls `sit(tableId, buyIn)` at once, no amount input and no expanding panel. The three cards are their own small block, a second `.ladder` grid rather than a ninth and tenth position paired into `GROUPS` and `CHIP_COLOURS`, which are sized for the eight-table ladder; their chip disc is one shared colour, not a colour per table.

**Table**: as today, with the header showing the table's name and blinds from the session, plus **Add chips**: between hands, the same number input clamped to `[busted ? min : 1, min(max - stack, bankroll)]`, defaulting to the top. The control appears exactly when that range is non-empty, which is the honest form of "stack below the maximum and bankroll above zero": it also drops the case of a busted hero whose roll cannot reach the re-buy minimum, where the notice names the price instead of a control offering a certain refusal. The busted state (today: only Leave) becomes this control plus Leave, which is overview section 3's "re-buy or leave" with no second widget. Disabled during a hand and while a settle or a leave is in flight; a click during a hand does nothing rather than deferring, because unlike Leave nothing is lost by asking again in a moment.

The between-hands window has to be made, not found: the client deals the next hand as soon as the pause after a settle ends. So an open Add chips panel holds the deal, and closing it (confirm or cancel) releases it. A failed `addChips` is resolved by one `open()` re-read whose answer is taken as the truth, the same shape `settleOnce` uses; only a re-read that also fails is put in front of the player. Leaving sets the session to undefined and refreshes, and the page renders the lobby.

The showdown line, the pills, the blurbs, the leave-after-hand flow do not change. The moods reset on session id, so a re-buy inside the same sitting keeps the bots' moods, which is right: the table did not change.

## Tests

- `test/table.test.ts`: `resume` with adds: a top-up after the last hand, a top-up between two hands (the second record's setup carries it), a bust and re-buy, `moves` equal to the count; a record reflecting more chips than the adds fund is refused by the existing guard; a top-up landing mid-hand still conserves chips and reconstructs the right stack. Expected stacks hand-authored from the money in and the hand deltas.
- `test/play.test.ts`: `currentSession` finds the table from the ledger, rebuilds a topped-up sitting, refuses an unknown table id and a join with none, refuses malformed and gapped `:add:` keys; a scripted sitting at Back Room with two top-ups asserts the ledger holds exactly join, add:0, add:1, leave, with `tableId` on the join alone; two concurrent sits fund one.
- `test/store-contract.ts`: the three `tableId` cases above, `toEqual`.
- Postgres: the schema script applies to an existing schema (column add and backfill idempotent).
- The walk (second commit): apply the app schema; sit at Back Room with a chosen buy-in; top up between hands; bust or leave; see the bankroll; a rung the bankroll cannot afford shown dimmed with its minimum.

## Decisions

- Table id as a ledger column rather than a prefix on the session id. The prefix would touch one function; the column touches the entry, both stores and the schema. The column is chosen because a ledger key is a money identifier and a parser over it is a second source of truth for a fact the row can simply carry.
- Hero stack by seeding the adds before the fold rather than a timeline merge or a separate formula: the adds are additive whatever their timing, and the existing guard does the checking.
- One add-chips control for top-up and re-buy: the spec describes two moments, the table layer already treats them as one move with one extra rule.
- No Max shortcut on either input: the default is already the top of the range.
- Same cast at every rung this increment. The ladder's plumbing and the rungs' identities are separate increments so a stats delta or a feel delta has one cause.

## Not in this increment

Per-table casts and tiers, table art and chip colours, session stats in the header, the review surface. Server-side verification of the sitting's outcome stays the v1 trust posture.
