# History Design

Sits above the table and account layers, still pure: no I/O, no timers. Turns what is already saved into what a person or an assistant reads back.

## What fundamentally matters

1. Nothing is hidden: every seat's hole cards are shown, because this is a training game and the point of reviewing a hand is seeing what the others held.
2. A career total is a fact about closed sittings only; an open sitting's stack is still on the table, not yet a result.
3. The module does no I/O; the script is the only thing that touches the database, and it only reads.

## Model

- `narrate(record: SessionHandRecord, names: readonly string[]): string[]`: one hand as lines, the familiar hand-history layout: the table and stakes, each seat's starting stack, blinds, every seat's hole cards, each street's cards and action line, an uncalled return, the showdown (hand rank category only, no kicker text), each pot's winner, and a result line of every seat's non-zero stack delta for the hand. `names[i]` is seat `i`'s display name; the caller puts the hero's at index 0. Verbs conjugate to the hero ("You fold") and to everyone else ("Gus folds"). When the record carries `savedAt`, the header line ends with the saved time to the minute, UTC (`Hand 3, The Vault ($25.00 / $50.00), button seat 4, 2026-09-15 13:57 UTC`), formatted by hand rather than with the wall-clock global the engine's determinism test bans from `src/`. Without `savedAt` the header is unchanged.
- `seatNames(record: SessionHandRecord): string[]`: the names `narrate` wants, built from the record alone. "You" at seat 0, every other seat its cast member's name (`memberOf`), the raw id when it is not one. Both `scripts/history.ts` and the History screen build names this way, so there is one function that knows how.
- `narrateLive(state: HandState, names: readonly string[], tableName: string): string[]`: the same walk as `narrate`, for a hand still on the table. Only the hero's (seat 0) hole cards, and any seat a `showdown` event has already revealed, are narrated; every other seat's cards are omitted entirely, never masked. It stops wherever `state.events` stops, so a hand mid-street ends after its last action, with one final `Pot $X` line (the seats' `handCommitted` summed) when the hand has not reached `handComplete`. The hand number comes from `handId` (`<sessionId>#<index>`, the shape `table.ts` writes), and the table name and blinds are the caller's and the state's own, since a live hand carries no `SessionHandRecord`. Both forms share one internal walk, parameterized by which seats it may reveal.
- `career(ledger, recordsBySession) -> { sessions: SessionLine[], rooms: RoomLine[] }`. Sessions are found from the ledger the way `currentSession` does (`<sid>:join`, `<sid>:add:<n>`, `<sid>:leave`; open when no leave entry exists), each folded against its records from `recordsBySession` (a `ReadonlyMap<sessionId, HandRecord[]>` the caller already fetched, so this stays synchronous). A session's `net` is the sum of its own ledger entries, whatever its state; a room's `net` sums only its closed sessions', since an open sitting's stack is not a settled result. `won`/`lost` count hands by the hero's per-hand stack delta, the same rule `table.ts`'s session tally uses. Rooms are in `LADDER` order, only the ones with a session; sessions are in start order.
- Money is formatted by one function in this module, `dollars`, cents to a dollar string with two decimals and thousands separators; the script reuses it rather than formatting twice.

## The script: `scripts/history.ts`

Bundled with esbuild like `scripts/gift.ts` (the store's parameter property trips the strip-types loader), read only, against `DATABASE_URL` and the app schema. Its header comment has the exact commands. Seat 0 is always "You"; other seats are named by `castFor`'s member for the player id (`memberOf`), falling back to the id if it is not a cast member. A `userId` argument may be a prefix, refused if it matches more than one account.

## Out of scope

No store change, no schema change. This layer is the text and the numbers; the History screen that reads it (`/history` and `/history/<sessionId>`) is `docs/app-design.md`'s.

## The study: `scripts/hands-study.ts`

Read only, bundled and run the same way as `scripts/history.ts`. Prints, per room in `LADDER` order, one user's hand, entry, and street-level bet stats; postflop folds to a hero bet or raise on every street, split into folded-a-better-hand and folded-for-80%-or-more-of-remaining-stack; postflop bets faced and folded; showdowns reached and won; the over-call check: every call of a hero postflop bet or raise, how many were below pot odds against a random hand on the board, and how often the caller won anyway; and the preflop re-raise picture: bot 3-bets or larger (count, median size as a multiple of the previous raise-to, and how often the re-raiser then folded flop or turn to a hero bet without a showdown) alongside how often the hero called a bot re-raise and for what net. The over-call check is the guard against the rooms calling too light after the river change of 2026-09-15 (`docs/bots-design.md` sections C and K): if callers are routinely ahead of a wide random baseline yet still call below its price and still win, the room's calling is looser than even that generous bar allows. Ends with the five biggest losing hands in the selection, narrated.
