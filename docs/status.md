# Status

Last updated 2026-09-02; `git log -1 -- docs/status.md` names the commit. Update this file whenever an increment lands.

## Where we are

Everything exists end to end and has been played twice: engine, table, account, store (memory and Supabase Postgres), the play loop, a Next.js app with Supabase Auth and server actions, a lobby that is the ladder, a table screen with top-up and re-buy, and forty bots across the eight rooms that play poker, read the seat, tilt, and bet and call their draws. 258 tests green, 29 of them against the live database. The study harness now plays the game: stacks carry from hand to hand and every seat re-buys the maximum when it busts, the hero's seat included, which is the table layer's rule for bots and not for the hero (he re-buys from a bankroll), so bust rate is `scripts/bankroll-study.ts`'s job. The bots measure the money in play against the effective stack rather than their own.

The second walk (2026-08-26, seven hands, records and ledger in the `app` schema matching the screen to the cent): Sam opened and folded to Yuki's three-bet at exactly 3x; Rita three-bet to $15 over a $5 open and took a $41 pot; Mel limped and showed a full house; Rita bet two thirds of the pot on the turn; limped pots were checked down; nobody committed more than 40% of a stack; leave-after-hand cashed out $140 to a $540 bankroll. The five regulars play like their blurbs.

Third walk (2026-08-26, after position and tilt): sit, three hands, leave-after-hand; Doyle value-bet aces up into a passive hero for a $106.50 pot, Sam took a small one, cash-out landed at $483.00 to the cent. Position and tilt are statistical and did not show in three hands through a throttled background tab; `npm run bots:stats -- 2000 1` shows them (Yuki hot 29% of hands, Mel 1.4%; the tight three a Chen point tighter early). Whether a tilted bot reads as tilted at the table is still an open question for the next walk with the tab in front.

Fourth walk (2026-08-27, the lobby): the ladder shows three rungs live at $533 and five dimmed with their minimum; sat at Back Room for a chosen $200 (bankroll $333, bots at $300); Yuki won a $140 pot from Sam; Add chips between hands offered $100 to the max, took $50 (stack $250, bankroll $283) and the next hand dealt; leave-after-hand cashed out to $533.00 exactly. `docs/lobby-design.md`.

Fifth walk (2026-08-27, the casts): Back Room seats Bruno, Faye, Otto, Cleo and Hank; Faye called down with six-seven on a paired board, which is her blurb; leave cashed out to $536.00 exactly. The per-rung stats table in `docs/bots-design.md` shows the climb: cast VPIP 25% in the two low rooms, 21% at The Grind, down to 10% at Nosebleeds. `docs/bots-design.md` holds the brain, the cast, the constants and the stats table; `npm run bots:stats -- 2000 1` reprints it.

Sixth walk (2026-09-01, the Kitchen Table with draws in, on the brain as of `9c258e8`, before the effective-stack change): sat for $150 at $636; Yuki three-barrelled pocket sevens into a called-down king-ten and paid $94.50; Doyle raised a limp and Sam three-bet over him; Sam bet a turned straight with ten-nine and Yuki raised it with bottom pair; Mel took $63 off Yuki with ace-king against king-seven; leave cashed out to $678.50 exactly. The regulars play like their blurbs with draws in; the same session's studies found the stack-depth effect described under "Next increment", so the table as walked is not the table the next commit ships.

Every sentence of overview section 2 is true in the app. The question left is not one a test or a scripted walk can answer: is this a game a person wants to keep playing? Only a real session at the low rooms, tab in front, produces that evidence.

## What is proven

- Engine: textbook NLHE. Evaluator verified against the published 7,462 five-card classes. Min-raise, short all-in (including aggregation, TDA 42), side pots, dead money, odd cents. 3,000 seeded random hands regenerate byte for byte. `docs/engine-design.md`.
- Table: buy-in bounds from the spec ladder, delta-applied hand results, hand bound to session and index by `handId`, event-driven replay, and `resume`: the sitting rebuilt from a buy-in and its saved records through the same post-hand step `finishHand` uses. `docs/table-design.md`.
- Account: one applier for every bankroll change, monotonic UTC-day bonus, safe-integer money and time. `docs/account-design.md`.
- Store: version compare-and-set, idempotency keys per entry, same-key-different-entry refused, hand saves keyed and divergence-checked. Contract suite runs unchanged on memory and Postgres. `docs/store-design.md`, `docs/postgres-store-design.md`.
- Play: `openAccount`, `claimBonus`, `sitDown`, `topUp`, `leaveTable`, `settleHand`, `currentSession`. Retries cannot post twice; a closed sitting cannot be funded; the open sitting is derived from the ledger and records, never held by a client. `docs/play-design.md`.
- App: sign-in only (the one user is created in the Supabase dashboard); every server action authenticates with `getClaims` and rebuilds the sitting server-side; the browser sends a `HandState` to settle and nothing else money-shaped. `docs/app-design.md`.

## Decisions worth knowing before touching anything

- The client is trusted for a hand's outcome: the `HandState` it settles is not re-derived. v1 posture: play chips, one user, no adversary. The record holds the seed and every event, so replay-and-compare, server-chosen seeds, and server-held hole cards can be added without changing the record shape.
- The server owns the sitting. The ledger names the open sitting and its buy-in; saved records give stacks, button, and count. A lost response is nothing; a refresh mid-hand abandons that hand at its start stack.
- One tab per sitting. Two tabs deal the same hand index; the second settle is refused and that tab re-reads.
- The client supplies each hand's seed. The server supplies the clock.
- A resumed sitting seats whoever its first record says sat; only a sitting with no hand yet takes its cast from the table. Casts can change without a migration.
- The join entry names the table (`ledger.table_id`); `currentSession` reads it from there and refuses a join with none. The schema script backfilled the pre-column joins to `kitchen` once. Deploy order is schema first, code second; a join written by old code after the backfill would strand that sitting until an operator sets its `table_id`, a one-user dev residual.
- Top-ups are keyed `<sid>:add:<move>` with the move index supplied by the client; a retry is refused as not the next move, a stale tab cannot fund a sitting it is not looking at, and `resume` seats every top-up before folding the hands.
- Every action re-reads the whole ledger and refolds the sitting's records. Fine at v1 sizes; a stored session row is the fix when it is not.
- Drizzle is not used; three tables and eight queries do not justify it.
- The runtime connects as the DB owner role; RLS protects only against the Data API. A least-privilege role is a deployment task.
- Auth stays despite being the largest piece of app code: the overview forbids auth shortcuts that need undoing. Trimmed to sign-in only, no `proxy.ts`, no browser Supabase client.

## Spec gaps (overview.md vs code)

- Section 5, bots as characters: one brain, forty regulars in eight rooms, five fixed per table (`docs/bots-design.md`). Tapping a bot's name shows its blurb. Draws are in the brain (`docs/bots-design.md` section I). Still missing: rotation (eight per room, five drawn), a visible tilt cue, multiway adjustment, and art.
- Section 6, the table experience: lobby and table, text-glyph cards, top-up and re-buy, no avatars, no chip-colour art, no session stats, no bot profiles beyond the blurb tap.
- Section 7.3, review surface: the store reads exist; no screens.
- Section 8, accounts: sign-in only, no sign-up, no settings.

## Next increment

The studies were reading a game nobody plays. Every tuning pass to here (the casts, the retune, draws) reset every stack to 150 big blinds before every hand; the table layer carries stacks and refills a bot only when it busts. Measured that way the brain was playing depth, not poker: whoever was deeper won out of all proportion, because both of its stack-relative measures read its own stack alone. The harness can carry now, and `effectiveStack` bounds those two measures by the largest opponent who has not folded (`docs/bots-design.md` section J). At equal starting stacks it is algebraically the old number, proved by a byte-identical `bots:stats` run on reset stacks. From $500 at the Kitchen, over the same 200 seeds, the solid hero went from -22.2 BB/100 and 67% of rolls busted to +3.8 and 10.5%.

Next: retune the ladder under carrying reads. The tables in "The ladder, measured" are superseded and get rewritten once, from six seeds of `ladder-study` at 50000 hands, `profile-grid` and `bankroll-study`, all carrying. One seed is not enough any more: a carrying run lets a seat ride a stack it won, and seed 1 reads the solid hero at 79.6 / -8.7 / -3.9 / -11.5 / 59.7 / 38.0 / -1.5 / -4.8 up the rungs, which is noise rather than an ordering. What survives one seed is that the station hero is punished at every rung and every pot got bigger. The first thing to look at is the commit weight: at `commit` 1 the bar pins at 0.9, so a deep seat now folds kings to a 30 big blind shove, which is the short stack's answer reaching a seat that should not give it. This is the shipped brain in the live game, not only in the studies: a bot facing a short opponent's shove folds everything but aces, and a person at the table will see it.

The post-change table has not been walked: the sixth walk above was on the equal-stack brain.

The pre-retune casts are at commit `61e5ea6`; the pre-draws brain is at `5caaece`; the equal-stack brain is at `9c258e8`.

## Practicalities

- The app and the test suite share one database but not one schema. The app connects with `search_path=app` (a constant in `app/store.ts`); the suite connects with the default `public`, where its `test_database_marker` lives. The marker check is unqualified, so it follows `search_path` and never designates the app's schema: `npm test` during a walk leaves the sitting on the screen alone. `npm run db:schema:app -- --schema app` creates and applies the app's schema.
- `.env.local` (gitignored) has `DATABASE_URL` and `TEST_DATABASE_URL`, both the session-mode pooler URL of the one Supabase project `poker-engine` (us-west-2), plus the two public Supabase values. That project is development-only and holds no user data; production will be a separate project whose URL never goes in `TEST_DATABASE_URL`.
- `certs/supabase-ca.crt` is Supabase's public root CA, committed on purpose. The app reads it from `<cwd>/certs`.
- `DATABASE_URL` must be the session-mode pooler URL, exactly like `TEST_DATABASE_URL`. The direct `db.<ref>.supabase.co` host is IPv6-only and fails with `ENOTFOUND` from this machine; the walk hit that first.
- `next build` and `next dev` rewrite `tsconfig.json` and `next-env.d.ts` on every start; revert both and delete `.next/` before committing. The rewrite also turns on `incremental`, which leaves `tsconfig.tsbuildinfo` behind (gitignored).
- `agentRules` is off in `next.config.ts`, so Next no longer appends its own section to `CLAUDE.md`.
- After a schema change, restart `next dev`: the running server holds Postgres statement state and keeps reporting a column that now exists as missing.
- Walking with the browser tools: keep the Poker tab in front. A hidden tab has its timers throttled by Chrome, so bots crawl and tool calls time out; the extension's synthetic clicks sometimes do not fire on this page, and driving the buttons from page JavaScript does. Chrome here cannot complete file downloads through automation; the user does those by hand.
- Relative imports inside `src/` carry explicit `.ts` extensions so `node --experimental-strip-types` can run a script against the engine without a bundler; `npm run bots:stats` is the first. Bundled callers (`app/`, tests) resolve either form.
