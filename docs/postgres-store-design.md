# Postgres Store Design

The second `Store` implementation, on Supabase Postgres. The design is fixed in `store-design.md`; this document covers what a real database adds, and it supersedes the schema sketch there.

## What fundamentally matters

1. The same contract suite passes unchanged against the real database, observably: the run reports tests passed, not skipped.
2. The constraints the memory store enforces in code are enforced by the database where the database can: primary keys, CHECK constraints, one transaction per posting.
3. The connection string is a secret that never touches the repo or the browser, and a test run can never truncate a database that is not designated for tests.

## Fixed decisions

- One dependency: `postgres` (postgres.js). No ORM. Three tables and eight queries do not justify Drizzle's config, codegen, and migration tooling; plain SQL in one file is smaller and is typechecked with everything else. The overview names Drizzle; adding it later is mechanical if the app's query surface grows.
- Connection: Supabase's direct host is IPv6-only and unreachable from an IPv4-only machine, so the session-mode pooler URL (port 5432) is the URL for development and tests. TLS verifies the server certificate against Supabase's CA, pinned in `certs/supabase-ca.crt`; postgres.js's `ssl: "require"` only encrypts. `src/db/connect.ts` is the one place a connection is opened; it fails closed if the CA file is missing or not a PEM, and a live test proves a wrong CA is rejected.
- Schema is `src/db/schema.sql`, applied by `npm run db:schema` (test target, the default) or `npm run db:schema:app -- --schema app` (app target; prints host and schema first), idempotent (`create table if not exists`). It enables row level security on every table with no policies, so nothing is readable through Supabase's Data API even if a table is exposed; the owner connection bypasses RLS. Accepted for now: the runtime connects as the owner role, so RLS protects only against the Data API; a least-privilege app role is a deployment task. Constraints: `bankroll >= 0`, `version >= 0`, `kind` in the four entry kinds, NOT NULL everywhere a value is required. Nullable columns: `accounts.last_bonus_at`, `ledger.session_id`, `ledger.table_id`, `hands.saved_at`. `table_id` is also added with `alter table ... add column if not exists`, followed by a one-off backfill (`update ledger set table_id = 'kitchen' where table_id is null and key like '%:join'`) so a ledger written before the column ends as true as a fresh one: every join written then was at the Kitchen Table, the only table the app ever sat at. Both statements are no-ops on every later run. `hands.saved_at` is added the same way (`alter table ... add column if not exists`, 2026-09-15); it is nullable on purpose, since a hand saved before the column existed has no saved time and nothing backfills it.
- Money and time columns are `bigint` read back as JS numbers; cents and epoch milliseconds fit a safe integer. postgres.js returns bigint as strings by default, so the store casts on read in one mapping function per table.
- `hands` stores the record as a single `record jsonb` column beside the key, `saved_seq bigserial`, and `saved_at bigint` (the server clock `saveHand` is called with). Read mapping is `row.record` with `savedAt: row.saved_at` folded in when the column is non-null (it arrives as a string; cast the way every other bigint column is); no other reassembly, no drift.
- `postEntry` is one transaction for both branches. Update: select the account row, run the shared `validatePosting`, then `update accounts set ... where user_id = $1 and version = $expected`; zero rows updated is `ConflictError`; then insert the ledger row. Creation: `validatePosting` with no stored row, then insert; a unique violation is `ConflictError`. After any `ConflictError`, the store checks whether the posting's key already sits in the ledger and, if so, returns the stored account: a concurrent writer applied this very posting first, which is success, not a conflict. The memory store sees the key before writing; Postgres can only see it after losing the race. A unique violation on the ledger insert is not a conflict: the account row was already updated by version, so it means the ledger was written outside the protocol. It throws a plain error naming corruption, so a caller does not retry it. No row lock: the conditional update already yields exactly one winner under concurrency, and the ledger primary key `(user_id, version)` makes a second write impossible.
- `saveHand` asserts ownership with the same helper the memory store uses (`assertHandOwner`, in `store.ts`), then `insert ... on conflict do nothing` with `saved_at` set to the passed-in `now`. On conflict, the re-read compare (`assertSameHand`) is unaffected by the stored time: it never looks at `savedAt`.
- Reads: `entries` orders by `version`; `handsBySession` by `hand_index`; `handsByBot` selects the user's hands by `saved_seq` and filters seats 1 to 5 in JS, as the memory store does. This reads a user's whole history; a side table or index is the known fix when a measurement asks for it. Every nullable column maps to an absent property, never `null`.
- `tallies` is one query, no row fetched into JS beyond the per-session aggregate: a `lateral` subselect finds each hand's `handComplete` event with `jsonb_array_elements(record -> 'events')` filtered to `type = 'handComplete'` and computes that hand's delta (`stacks -> 0` minus `record -> 'setup' -> 'seats' -> 0 -> 'stack'`, both cast to `bigint`), then the outer query groups by `session_id` and aggregates `count(*)`, `count(*) filter (where delta > 0)`, `count(*) filter (where delta < 0)`, and `sum(delta)`. A session with no saved hands never appears, since the query starts from `hands`. This replaced the History page's one `handsBySession` round trip per session plus loading every hand's full record just to count them.
- Pool `max` is 10, above the contract suite's widest fan-out, so its `Promise.all` races run on real concurrent connections. The overlap test proves two backends are actually involved.
- `src/index.ts` never exports anything under `src/db`; a test asserts it. The app imports `PostgresStore` from `src/db/postgres-store` on the server only.
- Tests read `TEST_DATABASE_URL`, never `DATABASE_URL`. `test/setup.ts` loads `.env.local` for the vitest process. `npm test` skips the DB suite with a printed reason when the variable is absent; `npm run test:db` fails instead of skipping. Before truncating, the suite requires a `test_database_marker` table that only the test-target schema script creates; every Supabase database is named `postgres`, so the name proves nothing. A database without the marker is never truncated. The app target refuses `public` and refuses a schema that already carries the marker. The guard lives in `src/db/test-guard.ts` and is unit-tested in both directions. For now the hosted project is development-only and holds no user data; when the app deploys, production is a separate project whose URL is never placed in `TEST_DATABASE_URL`.

## Schemas

The tests own `public` and stamp `test_database_marker` there; the app owns `app` and connects with `search_path=app`
as a startup parameter (`connect`'s `schema` argument, postgres.js's `connection` option). The marker check is
unqualified, so it resolves through the connection's own `search_path`: a connection into the app's schema is never
designated, and the suite can never truncate the app's tables. That is the invariant, and it holds whether or not the
two URLs name the same database. `npm run db:schema:app -- --schema app` creates the schema and applies `schema.sql`
into it. Because `search_path` is a request the server may ignore, both ends assert the schema they are actually in
before touching anything: the app's store builder, the schema script for either target, and the suite's `beforeAll`,
which also checks that the marker and the tables resolve on its own connection.

## Layout

```
src/db/schema.sql           tables, constraints, RLS
src/db/postgres-store.ts    PostgresStore(sql)
scripts/apply-schema.ts     npm run db:schema, npm run db:schema:app
test/setup.ts               loads .env.local
test/postgres-store.test.ts contract suite against TEST_DATABASE_URL
```

## Testing

The contract suite, unchanged, against the live database. Its `Promise.all` cases cannot distinguish overlap from serialization, so a Postgres-only test holds a row lock in one transaction and proves the racing posting cannot finish before the lock is released. Also Postgres-only: a wrong CA is rejected while the pinned one connects; the CHECK, foreign key, and primary key constraints are exercised with raw SQL; a ledger key collision is reported as corruption and rolls back; re-applying `schema.sql` over a ledger holding a pre-column join adds the column, backfills that row to `kitchen`, and changes nothing on a second run. Offline: the truncate guard and `connect()`'s fail-closed paths are unit-tested. Plus: the barrel-export guard.

## Out of scope

Auth, the app's server routes, RLS policies beyond enable, migrations tooling (the schema file is idempotent and there is one environment), transaction-mode pooling.
