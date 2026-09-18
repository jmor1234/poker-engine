# Store Design

The seam between the pure package and durable storage. The client runs the engine, the table, and the account layer; the store persists what they produce and enforces the few constraints a pure layer cannot.

## What fundamentally matters

1. Three durable facts: accounts, ledger entries, hand records. Nothing else is stored in v1.
2. Constraints only a store can enforce: one account per user; money moves serialized per account so a stale or replayed posting can never apply twice (a bonus is once per UTC day of the client-supplied clock; bounding that clock server-side is a later hardening); a hand stored once per (user, session, index) with resubmission a no-op; every read scoped to its owner.
3. One contract: an interface small enough to implement twice, with one test suite that every implementation passes. In-memory now, Supabase next, both against the same tests.

## Fixed decisions

- The store is async (`Promise`) because the real one is.
- `Account` carries a `version`, an integer the store increments on every write. The pure account layer copies it through untouched. Money writes are one primitive: `postEntry(expected, posting)`. With `expected` undefined it creates the account (conflict if one exists). Otherwise it writes the entry and the new account only if the stored account's `version` equals `expected.version`, and throws `ConflictError` if not. A version compare is monotonic, so a replayed posting after an intervening pair of moves that restored the balance still conflicts. Every entry also carries a client-derived idempotency `key` (see `play-design.md`); the store treats a repeated `(userId, key)` as already applied and returns the stored account without writing. `postEntry` returns the account it wrote.
- The store decides the account it writes from stored state and the entry alone: bankroll is stored plus amount, `lastBonusAt` is the entry's time for a bonus and otherwise unchanged, version is stored plus one. The client's `posting.account` is only checked for agreement (same `userId`s, same bankroll), never copied. The one client-supplied value that necessarily becomes stored state is the `userId` at creation, which is shape-validated; every other stored field is derived. A bonus must be exactly the daily amount and its day must be strictly later than the last claim's, so a backdated or rewound `entry.at` cannot mint; entry kinds are checked against the allowlist; ledger rows are written field by field. A bonus entry is rejected if the stored `lastBonusAt` is already in the same UTC day as `entry.at`. Creation must be the welcome posting for exactly the welcome amount. `entry.at` is validated as epoch milliseconds. The pure layer gates on what the client read; the store gates on what is actually stored.
- The clock is client-supplied in v1: `entry.at` comes from the client. The store bounds it but cannot know the true time; a server-assigned time is part of the later hardening.
- `saveHand(userId, record, now)` is insert-if-absent on `(userId, sessionId, handIndex)`. The same record again is a no-op; a different record at an existing key (a re-dealt hand) throws, compared by `seed` and `handId`, `savedAt` excluded since it is store-assigned and a retry never repeats it. It asserts `record.setup.seats[0].playerId === userId`, since the table layer seats the hero at 0 and the hero id is the user id; this convention is now load-bearing for storage and is noted in the table design. The store stamps the saved record with `savedAt: now` (epoch ms, validated the way the ledger's `entry.at` is), the server clock, never a value a client sends. A record saved before this field existed, or one a client builds itself, has no `savedAt`; every reader tolerates its absence.
- Reads: `getAccount(userId)`, `entries(userId)` in write order, `handsBySession(userId, sessionId)` by hand index, `handsByBot(userId, botId)` in save order. Save order is store-assigned (insertion order in memory, a sequence column in Postgres, since timestamps are not unique), which is the only cross-implementation order a clock-free record allows. Every read is scoped by user.
- `tallies(userId)` returns one `SessionTally` (`{ sessionId, hands, won, lost, net }`) per session that has at least one saved hand; a session with none is absent, never a zero row. Each hand's delta is `handComplete.stacks[0]` minus `setup.seats[0].stack`, the same rule `career` used to apply itself when it still folded raw records: `won` counts a positive delta, `lost` a negative one, a zero delta neither. It exists so the History page counts hands and sums the hero's results without loading every hand's full record, the way `career` needed to before this method.
- Everything returned is a copy; everything stored is a copy.
- Trust: in v1 the store believes the client, because there is no real money and no other player to cheat. The record shape allows server-side recomputation of bankroll deltas from events; that is a later hardening.
- The Supabase implementation and Drizzle schema wait for a Supabase project to exist. They are not stubbed. The schema is sketched below so the constraints are decided now.

## Layout

```
src/store.ts            Store, ConflictError, MemoryStore
test/store-contract.ts  the contract suite as a function of a store factory
test/store.test.ts      runs the contract against MemoryStore
```

## Interface

```ts
interface Store {
  getAccount(userId): Promise<Account | undefined>
  postEntry(expected: Account | undefined, posting: Posting): Promise<void>
  entries(userId): Promise<LedgerEntry[]>
  saveHand(userId, record: SessionHandRecord, now: number): Promise<void>
  handsBySession(userId, sessionId): Promise<SessionHandRecord[]>
  handsByBot(userId, botId): Promise<SessionHandRecord[]>
  tallies(userId): Promise<SessionTally[]>  // { sessionId, hands, won, lost, net }, one row per session with a saved hand
}
```

## Schema sketch (superseded by `postgres-store-design.md`, kept for the constraints it decided)

Cents fit a JS safe integer, so columns are plain `integer`/`bigint` read back as numbers, never as strings or BigInt.

- `accounts(user_id pk, bankroll, last_bonus_at null, version)`.
- `ledger(user_id, version, kind, amount, at, session_id null, table_id null, primary key (user_id, version))`. `table_id` is set on the join entry alone, so the ledger names the table a sitting is at; `assertSameEntry` compares it, `copyEntry` copies it, and the shape check accepts a non-empty string or absence.
- `hands(user_id, session_id, hand_index, table_id, seed, saved_seq bigserial, setup jsonb, events jsonb, primary key (user_id, session_id, hand_index))`. The per-bot query needs an index; chosen when it is built and measured.
- `postEntry` is one transaction: `update accounts set ... where user_id = ? and version = ?`, zero rows updated is the conflict, then the entry insert. Creation is an insert whose unique violation is the conflict.

## Testing

The contract suite, as a function of a factory: create then duplicate create conflicts; a stale `expected` conflicts and writes no entry; `Promise.all` of N bonus claims from the same read yields exactly one success, N-1 conflicts, one entry; the same for N cash-outs; a same-day bonus from a fresh read is rejected; wrong arithmetic and cross-user postings are rejected; `sum(entries) === bankroll` after every write; `saveHand` twice stores once and keeps the first `savedAt`, and a bad `now` is rejected; a join round-trips with its `table_id` while a non-join comes back without one, and re-posting a join key naming another table throws; two users under the same (session, index) both store and each reads only their own; `handsBySession` in index order across interleaved sessions; `handsByBot` only where that bot was seated and only that user's; `tallies` against a hand-authored oracle (a session with a won, a lost and a zero-delta hand nets and counts them correctly, a second session is separate, another user's hands never leak in, and a user with no saved hands gets an empty list rather than a zero row); inputs mutated after a write and outputs mutated after a read leave stored data unchanged.

## Out of scope

Auth, the Supabase client, the Drizzle schema file, server-side recomputation.
