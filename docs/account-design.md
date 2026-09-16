# Account Layer Design

The bankroll and everything that moves it. Pure, like the layers below: the clock is passed in.

## What fundamentally matters

1. The bankroll is one number, and it only changes through five movements: welcome gift, daily bonus, chips to the table, chips from the table, and an operator gift (a restake or a make-good, never posted by a client).
2. The bankroll never goes negative, and money is minted at most once per day.
3. Every movement is a ledger entry, so the bankroll is always re-derivable and every change is attributable.

## Fixed decisions

- Every mutation goes through one private applier that produces the entry and the new bankroll from the same amount, so they cannot disagree by construction. `Account.bankroll` and `lastBonusAt` are the running values this pure layer gates on; the storage layer owns reconciling them to the ledger.
- Amounts use `Cents`. Constants: welcome 50_000, daily bonus 5_000. A test checks them against the spec's dollar figures and against the ladder (the welcome gift buys the Kitchen Table minimum several times over).
- Entry kinds: `welcome`, `bonus`, `buyIn` (join and top-up), `cashOut`, `gift` (chips handed to an account by the operator, positive only, key `gift:<something>`, posted by `scripts/gift.ts` and never by a client). Amounts are signed; the sum is the bankroll. Table entries carry the `sessionId` they belong to.
- Daily bonus: once per UTC calendar day, computed as an integer day index from epoch milliseconds in one small function. The gate is monotonic: a claim is allowed only when today's index is strictly greater than the last claim's, so a clock that moves backwards cannot mint. UTC is a default, not a product decision; a timezone offset can be added to the day function later.
- `now` is validated everywhere it is taken as a safe non-negative integer no later than the year 3000, so seconds or microseconds passed by mistake are rejected rather than written into `lastBonusAt`. A rehydrated `lastBonusAt` is validated the same way before it gates anything. Amounts and balances are safe integers.
- Table movements: a negative delta is a buy-in or top-up and must not exceed the bankroll (this check is authoritative; the table layer's own check is an early convenience on a caller-supplied value). A non-negative delta is a cash-out, and zero is legal because a busted hero leaves with nothing. Cash-outs arrive as `leave()`'s positive stack; buy-ins as the table layer's negative `bankrollDelta`.
- All rejected inputs throw, matching the rest of the package. `canClaimDailyBonus` exists so the expected already-claimed state is a query, not an exception.
- Trust boundary: this layer validates arithmetic. Whether a delta really came from a session the user owns is the persistence/auth layer's job, where bankroll deltas are recomputed from the submitted records.

## Storage requirements carried forward

Named here so the persistence design inherits them: unique `userId` on account creation (welcome exactly once); a conditional write on `lastBonusAt` or a unique `(userId, day)` for bonus entries (once per day under concurrency); the entry idempotency key is `LedgerEntry.key`, derived from inputs the client already holds (`welcome`, `bonus:<day>`, `<sessionId>:join`, `<sessionId>:add:<n>`, `<sessionId>:leave`), unique per user. The entry shape is deliberately minimal and expected to be revisited then.

## Layout

```
src/account.ts   Account, LedgerEntry, createAccount, canClaimDailyBonus, claimDailyBonus, applyTableMove, utcDay
test/account.test.ts
```

## Model

- `Account`: `{ userId, bankroll, lastBonusAt?: number }`.
- `LedgerEntry`: `{ userId, kind, amount, at, sessionId? }`.
- `createAccount(userId, now) -> { account, entry }`.
- `canClaimDailyBonus(account, now) -> boolean`; `claimDailyBonus(account, now) -> { account, entry }`, throws when not claimable.
- `applyTableMove(account, bankrollDelta, sessionId, now) -> { account, entry }`.

## Testing

Constants against the spec and the ladder; one timeline through a day boundary (claim, reject same day, reject at 23:59:59.999, accept at 00:00:00.000, reject on a backwards clock, accept the next day); delta boundaries (equal to the bankroll allowed, one cent more rejected, zero accepted as cash-out, non-integer rejected) and both signs recorded with the right kind; `now` validation; and one hand-computed sequence create, bonus, buy-in, cash-out with expected bankroll figures written from the spec, asserting bankroll equals the entry sum.

## Out of scope

Persistence, auth, session id issuance.
