# Status

Last updated at commit `fff9974` (2026-08-26). Update this file whenever an increment lands.

## Where we are

Everything exists end to end and has been played: engine, table, account, store (memory and Supabase Postgres), the play loop, and a Next.js app with Supabase Auth, server actions, and a table screen. 196 tests green, 26 of them against the live database. The first browser walk (2026-08-26) signed in, sat, played hands to showdown, raised through the size box, and asked to leave mid-hand and was cashed out after it; the ledger and hand records matched the screen.

The question has moved from "is the poker correct?" (yes) to "is this a game anyone wants to play?". The walk's answer was that the table works and moves at the right pace, and the baseline bots were maniacs: three of them got 150 big blinds in preflop with 8-8, A-6 and T-2. `decide` now answers to the price of a call and to the stack, sizes look chosen by a person, and the five regulars in `src/bots/cast.ts` play like their blurbs.

An independent review of that brain found four real defects, all fixed: strength counted a board's own pair as the bot's hand (7-2 on 8-8-3 called bets), Chen's integer scale left the preflop bar quantized in steps of 0.05, an unbounded bar folded a flush to a big enough bet, and the stack cap was preflop-only and measured the wrong stack. Strength now comes from the hole cards, the bar is bounded at 0.9 so anything from a flush up continues at any price, the cap runs on every street against the starting stack, and with those in place the price weight is 0.2 and stickiness is a knob that decides real spots. A final round on the same brain graded what the earlier fix had flattened: an overpair now has its own band ordered by its rank (A-A over K-K), a pocket pair never borrows a kicker from the board, a board that makes trips or quads by itself is worth the kicker the hole cards play rather than nothing, and pairs are graded against the board with its duplicates. `docs/bots-design.md` is the source of truth. `npm run bots:stats -- 2000 1`:

| Bot | VPIP | PFR | PFR/VPIP | preflop all-in | showdown |
|---|---|---|---|---|---|
| Mel | 6.8% | 2.3% | 0.34 | 0.0% | 4.1% |
| Doyle | 16.1% | 10.3% | 0.64 | 0.0% | 5.4% |
| Rita | 23.8% | 10.3% | 0.43 | 0.0% | 8.0% |
| Sam | 41.2% | 6.8% | 0.17 | 0.0% | 19.4% |
| Yuki | 48.5% | 38.6% | 0.80 | 0.0% | 13.0% |
| Guest | 17.6% | 9.7% | 0.55 | 0.0% | 6.8% |

`test/bots-stats.test.ts` holds the same shape as a contract over 1500 hands: a VPIP band per regular, the strict VPIP ordering, PFR/VPIP floors for Doyle and Yuki and a ceiling for Sam, preflop all-in under 1%, and Sam at the top of the showdown column. The same bands hold on seeds 2 to 4. The bots still have no tilt and no positional awareness; that is the next pass, not a defect.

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

- Section 5, bots as characters: the baseline plays real poker and the five regulars have names, blurbs and timing (`docs/bots-design.md`). Tapping a bot's name shows its blurb under the table. Still missing: tilt, positional awareness, draws and multiway adjustment, the other seven tiers, and art.
- Section 6, the table experience: one screen, text-glyph cards, no avatars, no lobby, no top-up, no session stats, no bot profiles beyond the blurb tap.
- Section 7.3, review surface: the store reads exist; no screens.
- Section 8, accounts: sign-in only, no sign-up, no settings.

## Next increment

The regulars were walked (2026-08-26, six hands in the `app` schema, records and ledger matching the screen): Sam opened, Yuki three-bet to exactly 3x and Sam folded; Rita three-bet to $15 over a $5 open and took a $41 pot; Mel limped and showed a full house; limped pots were checked down; nobody committed more than 40% of a stack; every size was a round number. The blurbs hold at the table. Pace is right, and a hidden browser tab throttles the bot timers to a crawl, which is Chrome, not the game.

Then: Finish the characters: tilt (a bot that just lost a big pot plays looser and faster for a few hands) and positional awareness (the bar moves with seats left to act), judged at the table with `npm run bots:stats` beside the walk. Then lobby and top-up, then the session review surface with replay.

## Practicalities

- The app and the test suite share one database but not one schema. The app connects with `search_path=app` (a constant in `app/store.ts`); the suite connects with the default `public`, where its `test_database_marker` lives. The marker check is unqualified, so it follows `search_path` and never designates the app's schema: `npm test` during a walk leaves the sitting on the screen alone. `npm run db:schema:app -- --schema app` creates and applies the app's schema.
- `.env.local` (gitignored) has `DATABASE_URL` and `TEST_DATABASE_URL`, both the session-mode pooler URL of the one Supabase project `poker-engine` (us-west-2), plus the two public Supabase values. That project is development-only and holds no user data; production will be a separate project whose URL never goes in `TEST_DATABASE_URL`.
- `certs/supabase-ca.crt` is Supabase's public root CA, committed on purpose. The app reads it from `<cwd>/certs`.
- `DATABASE_URL` must be the session-mode pooler URL, exactly like `TEST_DATABASE_URL`. The direct `db.<ref>.supabase.co` host is IPv6-only and fails with `ENOTFOUND` from this machine; the walk hit that first.
- `next build` and `next dev` rewrite `tsconfig.json` and `next-env.d.ts` on every start; revert both and delete `.next/` before committing. The rewrite also turns on `incremental`, which leaves `tsconfig.tsbuildinfo` behind (gitignored).
- `agentRules` is off in `next.config.ts`, so Next no longer appends its own section to `CLAUDE.md`.
- Chrome on this machine cannot complete file downloads through automation; the user does those by hand.
- Relative imports inside `src/` carry explicit `.ts` extensions so `node --experimental-strip-types` can run a script against the engine without a bundler; `npm run bots:stats` is the first. Bundled callers (`app/`, tests) resolve either form.
