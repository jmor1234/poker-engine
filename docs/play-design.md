# Play Flow Design

The loop a client runs: compose engine, table, account, and store. This layer adds no rules. Every rule already lives below it; its job is order.

## What fundamentally matters

1. Every store write is resumable: each function is one pure computation followed by one store write, and repeating the whole function with the same inputs cannot move money or write a record twice.
2. A hand's record is saved before the client can deal the next hand; bankroll postings go through the store's compare-and-set.
3. The hero's decisions come from outside. Bots decide through `PlayerView`, using `decide` directly.

## Fixed decisions

- **Idempotency keys on ledger entries.** Every `LedgerEntry` carries a `key` derived from inputs the client already holds, so a retry regenerates the same key: `welcome`, `bonus:<utcDay>`, `<sessionId>:join`, `<sessionId>:add:<n>` (n is the session's move counter), `<sessionId>:leave`. The store enforces `(userId, key)` unique and treats a repeated key with the same entry as already applied: it writes nothing and returns the stored account. A repeated key with a different entry (amount, kind, or session) throws a plain error; retrying cannot make it right. The shape checks run before the key lookup, so a malformed posting is never reported as applied. This is the difference between "the retry conflicts" (stale version, the client re-reads and asks again) and "the retry was already done" (same key, nothing happens). Both are safe; neither posts twice.
- `postEntry` returns the `Account` it wrote, so the client's copy is always the store's answer. One source of truth, one fewer read.
- `saveHand` stays insert-if-absent, but a different record at an existing key (a re-dealt hand at the same index, or the same deal played differently) throws instead of being swallowed: the stores compare `seed`, `setup`, and `events` on collision, through a key-sorted serialization because jsonb reorders object keys. Same record, no-op; different record, error. This lands as a contract case.
- The hero id is the account's `userId`, always. `sitDown` never takes a hero name; the store requires `seats[0].playerId === userId` and this makes it true by construction.
- Functions: `openAccount`, `claimBonus`, `sitDown`, `topUp`, `leaveTable`, `settleHand`. Names differ from the table layer's so the barrel has no collisions. Dealing (`startNextHand`) and bot decisions (`decide` on `playerView`) are already public and need no wrapper; a client applies bot and hero actions through the same `apply`.
- `openAccount` reads, else creates. Creation is idempotent in the store (the `welcome` key), so two devices creating at once both receive the one account.
- `sitDown` and `topUp` share one private `postMove`: it reads the ledger once; `topUp` requires the session's `join` entry; any `leave` entry refuses the move; then `postEntry`. If the posting's key is already in the ledger, or the store's answer is not exactly one version ahead of what the client held (the race where the key lands between the read and the write), `postMove` throws `AlreadyAppliedError` instead of returning: the client's session value is the only record of the stack, so a replay must never synthesize a fresh one. One exception, by construction: a `sitDown` replay whose join landed but whose sitting is untouched (no other entry for that session, no hand saved) returns the deterministic fresh session, because it is still the truth; this is what a lost acknowledgement needs. Session ids and move counters are validated wherever they enter a ledger key, so keys cannot be forged through a client-held session value. Residual, accepted for v1: one client per sitting. Two devices holding different stacks for the same open session and posting the same move at once would both be handed a session while the ledger paid once; multi-device play of one sitting is not a v1 scenario. Session ids are validated at `join` (`[\w.-]{1,64}`) so every derived ledger key fits by construction. The ledger read is a full per-user read, fine at v1 sizes; a keyed lookup is the known fix if it ever measures. A `ConflictError` means the account changed under the client; nothing moved; re-read and ask again. Whether the client's value is stale, replayed, or carries a never-used move key, a session that has been left can never be funded again.
- `leaveTable` always posts under the `leave` key, a zero cash-out when the hero is busted: that entry is the sentinel that closes the session, so it must exist in every case. It refuses a session with no `join` entry, so an id cannot be burned before it is used. A second call with the same stack is a no-op; with a different stack it is a reused key and throws. Leaving is one-way: the stack the client's session value holds is the only record of what is on the table, so a leave with the wrong amount, zero included, cannot be corrected afterwards. That is the v1 trust posture (the client is trusted for the sitting's outcome), and it holds for every amount, not only zero.
- `settleHand(store, account, session, state)` runs `finishHand`, saves the record under the authenticated `account.userId`, and returns `finishHand`'s result including refills. Save first, return second: the client cannot deal until the record is stored.
- `now` is threaded from the caller into every posting function, as in the account layer. Seeds are the caller's; the deck is predictable to whoever supplies the seed, accepted because the hero owns the client and nothing is competitive.
- Trust: `userId` must come from an authenticated session server-side, never from a request body. This layer and `PostgresStore` are trusted-caller only.
- The in-memory `Session` is not durable. A crash mid-sitting leaves the buy-in debited; the ledger's `join` entry (sessionId, amount) and the last saved record's `handComplete` are the recovery anchors for a later feature. Stated so the gap is known.

## Layout

```
src/play.ts       six functions over a Store
test/play.test.ts through MemoryStore only: it already produces every failure this layer handles
```

## Testing

Each increment ships with its test: (1) keys and `postEntry` returning the account, in the contract suite: a repeated key writes nothing and returns the stored account; the returned account equals a following `getAccount`; a divergent `saveHand` throws. (2) `openAccount` on an existing account posts nothing. (3) A scripted sitting through `MemoryStore` with a known count of joins, top-ups, and leaves, asserting the ledger holds exactly those entries (a count the store cannot derive from itself), `settleHand` called twice saves once and returns the same session, a stale `sitDown` conflicts and moves nothing then succeeds after a re-read, a repeated `leaveTable` posts once, a busted leave posts nothing, and a re-dealt hand at a settled index throws. Money conservation across a sitting is already proven in `test/table.test.ts` and is not re-derived.

## Out of scope

Cast selection, timing and tilt tuning, session recovery, the UI, auth. Also deferred: linking a cash-out's amount to its session's buy-ins and hand results at the store; today the store checks arithmetic and the client is trusted for the sitting's outcome (the v1 trust posture).
