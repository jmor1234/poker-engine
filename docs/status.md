# Status

Last updated 2026-08-26; `git log -1 -- docs/status.md` names the commit. Update this file whenever an increment lands.

## Where we are

Everything exists end to end and has been played twice: engine, table, account, store (memory and Supabase Postgres), the play loop, a Next.js app with Supabase Auth and server actions, a table screen, and bots that play poker, read the seat, and tilt. 206 tests green, 26 of them against the live database.

The second walk (2026-08-26, seven hands, records and ledger in the `app` schema matching the screen to the cent): Sam opened and folded to Yuki's three-bet at exactly 3x; Rita three-bet to $15 over a $5 open and took a $41 pot; Mel limped and showed a full house; Rita bet two thirds of the pot on the turn; limped pots were checked down; nobody committed more than 40% of a stack; leave-after-hand cashed out $140 to a $540 bankroll. The five regulars play like their blurbs.

Third walk (2026-08-26, after position and tilt): sit, three hands, leave-after-hand; Doyle value-bet aces up into a passive hero for a $106.50 pot, Sam took a small one, cash-out landed at $483.00 to the cent. Position and tilt are statistical and did not show in three hands through a throttled background tab; `npm run bots:stats -- 2000 1` shows them (Yuki hot 29% of hands, Mel 1.4%; the tight three a Chen point tighter early). Whether a tilted bot reads as tilted at the table is still an open question for the next walk with the tab in front. `docs/bots-design.md` holds the brain, the cast, the constants and the stats table; `npm run bots:stats -- 2000 1` reprints it.

The question is no longer whether the poker is correct or whether the table is playable. It is which missing piece of the product the next person at the table will miss first.

## What is proven

- Engine: textbook NLHE. Evaluator verified against the published 7,462 five-card classes. Min-raise, short all-in (including aggregation, TDA 42), side pots, dead money, odd cents. 3,000 seeded random hands regenerate byte for byte. `docs/engine-design.md`.
- Table: buy-in bounds from the spec ladder, delta-applied hand results, hand bound to session and index by `handId`, event-driven replay, and `resume`: the sitting rebuilt from a buy-in and its saved records through the same post-hand step `finishHand` uses. `docs/table-design.md`.
- Account: one applier for every bankroll change, monotonic UTC-day bonus, safe-integer money and time. `docs/account-design.md`.
- Store: version compare-and-set, idempotency keys per entry, same-key-different-entry refused, hand saves keyed and divergence-checked. Contract suite runs unchanged on memory and Postgres. `docs/store-design.md`, `docs/postgres-store-design.md`.
- Play: `openAccount`, `claimBonus`, `sitDown`, `topUp`, `leaveTable`, `settleHand`, `currentSession`. Retries cannot post twice; a closed sitting cannot be funded; the open sitting is derived from the ledger and records, never held by a client. `docs/play-design.md`.
- App: sign-in only (the one user is created in the Supabase dashboard); every server action authenticates with `getClaims` and rebuilds the sitting server-side; the browser sends a `HandState` to settle and nothing else money-shaped. `docs/app-design.md`.

## Decisions worth knowing before touching anything

- The client is trusted for a hand's outcome: the `HandState` it settles is not re-derived. v1 posture: play chips, one user, no adversary. The record holds the seed and every event, so replay-and-compare, server-chosen seeds, and server-held hole cards can be added without changing the record shape.
- The server owns the sitting. The ledger names the open sitting and its buy-in; saved records give stacks, button, and count. A lost response is nothing; a refresh mid-hand abandons that hand at its start stack. `resume` refuses a topped-up sitting, and nothing tops up yet.
- One tab per sitting. Two tabs deal the same hand index; the second settle is refused and that tab re-reads.
- The client supplies each hand's seed. The server supplies the clock.
- Only the Kitchen Table exists in the app; the ledger does not record which table a sitting is at, and `currentSession` takes the table from the caller. The lobby increment stores it.
- Every action re-reads the whole ledger and refolds the sitting's records. Fine at v1 sizes; a stored session row is the fix when it is not.
- Drizzle is not used; three tables and eight queries do not justify it.
- The runtime connects as the DB owner role; RLS protects only against the Data API. A least-privilege role is a deployment task.
- Auth stays despite being the largest piece of app code: the overview forbids auth shortcuts that need undoing. Trimmed to sign-in only, no `proxy.ts`, no browser Supabase client.

## Spec gaps (overview.md vs code)

- Section 5, bots as characters: the baseline plays real poker and the five regulars have names, blurbs and timing (`docs/bots-design.md`). Tapping a bot's name shows its blurb under the table. Position and tilt are in (`docs/bots-design.md` G and H); no visible tilt cue yet. Still missing: draws and multiway adjustment, the other seven tiers, and art.
- Section 6, the table experience: one screen, text-glyph cards, no avatars, no lobby, no top-up, no session stats, no bot profiles beyond the blurb tap.
- Section 7.3, review surface: the store reads exist; no screens.
- Section 8, accounts: sign-in only, no sign-up, no settings.

## Next increment

The lobby: the ladder, table choice, buy-in choice, top-up. That means the ledger recording which table a sitting is at (today `currentSession` takes the table from the caller and only the Kitchen Table exists) and `resume` learning to fold `:add:` entries. Then the review surface with replay and per-bot pages. A tilt cue on the seat waits for a walk that says one is needed.

## Practicalities

- The app and the test suite share one database but not one schema. The app connects with `search_path=app` (a constant in `app/store.ts`); the suite connects with the default `public`, where its `test_database_marker` lives. The marker check is unqualified, so it follows `search_path` and never designates the app's schema: `npm test` during a walk leaves the sitting on the screen alone. `npm run db:schema:app -- --schema app` creates and applies the app's schema.
- `.env.local` (gitignored) has `DATABASE_URL` and `TEST_DATABASE_URL`, both the session-mode pooler URL of the one Supabase project `poker-engine` (us-west-2), plus the two public Supabase values. That project is development-only and holds no user data; production will be a separate project whose URL never goes in `TEST_DATABASE_URL`.
- `certs/supabase-ca.crt` is Supabase's public root CA, committed on purpose. The app reads it from `<cwd>/certs`.
- `DATABASE_URL` must be the session-mode pooler URL, exactly like `TEST_DATABASE_URL`. The direct `db.<ref>.supabase.co` host is IPv6-only and fails with `ENOTFOUND` from this machine; the walk hit that first.
- `next build` and `next dev` rewrite `tsconfig.json` and `next-env.d.ts` on every start; revert both and delete `.next/` before committing. The rewrite also turns on `incremental`, which leaves `tsconfig.tsbuildinfo` behind (gitignored).
- `agentRules` is off in `next.config.ts`, so Next no longer appends its own section to `CLAUDE.md`.
- Walking with the browser tools: keep the Poker tab in front. A hidden tab has its timers throttled by Chrome, so bots crawl and tool calls time out; the extension's synthetic clicks sometimes do not fire on this page, and driving the buttons from page JavaScript does. Chrome here cannot complete file downloads through automation; the user does those by hand.
- Relative imports inside `src/` carry explicit `.ts` extensions so `node --experimental-strip-types` can run a script against the engine without a bundler; `npm run bots:stats` is the first. Bundled callers (`app/`, tests) resolve either form.
