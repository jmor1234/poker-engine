# Status

Last updated 2026-09-03; `git log -1 -- docs/status.md` names the commit. Update this file whenever an increment lands. Read `overview.md` and `CLAUDE.md` first, then this.

## Where we are

The game exists end to end: engine, table, account, store (memory and Supabase Postgres), the play loop, a Next.js app with Supabase Auth and server actions, a lobby that is the ladder, a table screen with top-up and re-buy, and forty bots across eight rooms that play poker, read the seat, tilt, and bet and call their draws. 260 tests green, 29 of them against the live database. Every layer has a design doc in `docs/` that is the source of truth for its decisions.

Eight browser walks so far, each cashing out to the cent and each finding the regulars playing like their blurbs. The seventh (2026-09-03, the Kitchen Table on the shipped brain, `d2d0636`) played eighteen hands with every hand start conserving chips to the cent, saw a split pot paid to the cent, topped up $44.25 between hands to exactly $150.00, and left mid-hand to a lobby bankroll of $684.25, the cash-out exact; the server log showed no errors. A hidden tab throttles page timers, so a scripted walk drives its clicks from a Web Worker. The eighth (2026-09-03, signed out, `79dae97`) checked only the sign-in page's rendering: both buttons with distinct action ids, the fixed text for each code, `__proto__` falling through, the error winning over the notice; no account was created. The user does not play-test; the studies are how the game is evaluated, and a walk checks that the screen shows what the engine did.

The last session found that every number anyone had read about the bots came from a harness that reset every stack to 150 big blinds before every hand, while the game carries stacks and refills a bot only when it busts. Measured the way the game plays, a solid player was losing 24 BB/100 at the first rung and 70% of $500 rolls busted inside 2000 hands. The cause was the brain measuring its commit term and its stack cap against its own stack alone, so whoever was deeper won out of all proportion. Both now measure the effective stack (`docs/bots-design.md` section J). At the Kitchen, carrying, the same player is now +4.3 BB/100 with 11% of rolls busting and a median roll of $559.50 from $500. Every ladder number read before that fix is void; the harness can carry now and all the study scripts use it.

This session measured the loop itself. `scripts/climb-study.ts` plays a roll up the ladder from the gift the way the lobby allows it: the hero rides its stack and stands up only when short or when the roll affords the next rung. With the solid hero and a two-buy-in margin, 67% of $500 rolls are dead within 20000 hands, 57% sit at the Grind at some point, 40% at Club Level, 20% at High Society, none at Nosebleeds, and the median roll ends at $21. A roll that never leaves the Kitchen dies 59% of the time. The game tells players apart: the loose hero dies 89% of the time. The rungs order correctly. Two fixes were tested and refuted the same day: the casts are not too good (the Kitchen fish already lose 55 BB/100 between them) and the commit weight only trades death for speed. With the daily bonus the spec designed, played at 100 hands a day, no solid roll ever waits for a seat, every one sits at Club Level within 20000 hands, 82% at High Society, 11% at Nosebleeds, and the loose hero climbs visibly less. The bonus is the escalator through the low rungs; from Club Level up the climb is play. The numbers and the refutations are in `docs/bots-design.md`, "What the studies taught".

## What is proven

- Engine: textbook NLHE. Evaluator verified against the published 7,462 five-card classes. Min-raise, short all-in (including aggregation, TDA 42), side pots, dead money, odd cents. 3,000 seeded random hands regenerate byte for byte. `docs/engine-design.md`.
- Table: buy-in bounds from the spec ladder, delta-applied hand results, hand bound to session and index by `handId`, event-driven replay, and `resume`: the sitting rebuilt from a buy-in, its top-ups and its saved records through the same post-hand step `finishHand` uses. `docs/table-design.md`.
- Account: one applier for every bankroll change, monotonic UTC-day bonus, safe-integer money and time. `docs/account-design.md`.
- Store: version compare-and-set, idempotency keys per entry, same-key-different-entry refused, hand saves keyed and divergence-checked. Contract suite runs unchanged on memory and Postgres. `docs/store-design.md`, `docs/postgres-store-design.md`.
- Play: `openAccount`, `claimBonus`, `sitDown`, `topUp`, `leaveTable`, `settleHand`, `currentSession`. Retries cannot post twice; a closed sitting cannot be funded; the open sitting is derived from the ledger and records, never held by a client. `docs/play-design.md`.
- App: sign-up and sign-in, email and password, the account confirmed by email when the project's Confirm email setting is on; every server action authenticates with `getClaims` and rebuilds the sitting server-side; the browser sends a `HandState` to settle and nothing else money-shaped. `docs/app-design.md`, `docs/lobby-design.md`.
- Bots: one brain (`src/bots/decide.ts`), seven knobs, forty regulars. Draws graded as equity, proved against an evaluator enumeration. Stack-relative decisions read the effective stack, proved identical to the old brain at equal stacks. `docs/bots-design.md`.

## Decisions worth knowing before touching anything

- The client is trusted for a hand's outcome: the `HandState` it settles is not re-derived. v1 posture: play chips, one user, no adversary. The record holds the seed and every event, so replay-and-compare, server-chosen seeds, and server-held hole cards can be added without changing the record shape.
- The server owns the sitting. The ledger names the open sitting, its table and its buy-in; saved records give stacks, button, and count. A lost response is nothing; a refresh mid-hand abandons that hand at its start stack.
- One tab per sitting. Two tabs deal the same hand index; the second settle is refused and that tab re-reads.
- The client supplies each hand's seed. The server supplies the clock.
- A resumed sitting seats whoever its first record says sat; only a sitting with no hand yet takes its cast from the table. Casts can change without a migration.
- The join entry names the table (`ledger.table_id`); `currentSession` reads it from there and refuses a join with none. Deploy order is schema first, code second.
- Top-ups are keyed `<sid>:add:<move>` with the move index supplied by the client; a retry is refused as not the next move, and `resume` seats every top-up before folding the hands.
- Every action re-reads the whole ledger and refolds the sitting's records. Fine at v1 sizes; a stored session row is the fix when it is not.
- Drizzle is not used; three tables and eight queries do not justify it. The runtime connects as the DB owner role; a least-privilege role is a deployment task. Auth stays: sign-up and sign-in on email and password, no shortcut to undo.
- Bot studies play the game: stacks carry and a busted seat re-buys the maximum (`test/bots/simulate.ts` with `carry`). The two assertion suites (`test/casts.test.ts`, `test/bots-stats.test.ts`) stay on reset stacks, where their invariants mean something and a moved band is attributable to the brain alone. A single carrying seed is noise: a seat can ride a stack it won.
- Known and shipped: a bot facing a shove for the whole effective stack has `commit` 1, the bar pins at 0.9, and it folds everything but aces. That is the brain's short-stack rule reaching deep seats through the effective stack; a person at the table can see it. It is the brain's next item after the base of the ladder is fixed.
- The climb study is the product's success metric: `node --experimental-strip-types scripts/climb-study.ts [profile] [runs] [hands] [margin] [hands per day]`, ten to fifteen minutes for 100 rolls of 20000 hands. Margin 1 is the lobby's own permission, 2 a careful player, a huge margin pins the hero at the Kitchen. Hands per day 0 (the default) reads play alone; 100 is a casual player with the daily bonus, and that is the designed economy.

## Spec gaps (overview.md vs code)

- Section 5, bots as characters: one brain, forty regulars in eight rooms, five fixed per table. Tapping a bot's name shows its blurb. Still missing: rotation (eight per room, five drawn), a visible tilt cue, multiway adjustment, and art.
- Section 6, the table experience: lobby and table, text-glyph cards, top-up and re-buy, no avatars, no chip-colour art, no session stats, no bot profiles beyond the blurb tap.
- Section 7.3, review surface: the store reads exist; no screens.
- Section 8, accounts: sign-up and sign-in exist, no settings. The fresh sign-up walk (create an account, receive the mail, confirm, sign in, see $500) is pending.

## What matters next

The product is one loop: start on the welcome gift, climb eight rooms on a bankroll against characters, with the tension of risking the roll to move up. The climb study measures it, and with the daily bonus the loop closes: the low rungs are an escalator, the climb from Club Level up is played on merit, and a better player gets further. The economy is done. Every study hero is a bot wearing knobs, so what a person feels at the table is the one thing no study can read, and the remaining questions are answered there.

Next, in the order a first outside player needs them: the fresh sign-up walk (create an account, receive the mail, confirm, sign in, see $500), which is the user's, since the agent cannot create accounts; then what makes the characters land there, a visible tilt cue and rotation (eight regulars per room, five drawn); then session stats and the review surface. Not the brain, not the casts, not the commit weight, not the depth effect: the first two are read-complete, the last two were tested or reasoned out this week and are recorded in `docs/bots-design.md`.

History, if a number is ever needed: the pre-retune casts are at `61e5ea6`, the pre-draws brain at `5caaece`, the equal-stack brain at `9c258e8`; the superseded ladder tables are in the git history of `docs/bots-design.md` before the consolidation that followed `0003352`. The Kitchen-only bankroll study the climb study replaced is at `09fc1a6`.

## Practicalities

- The app and the test suite share one database but not one schema. The app connects with `search_path=app` (a constant in `app/store.ts`); the suite connects with the default `public`, where its `test_database_marker` lives. `npm run db:schema:app -- --schema app` creates and applies the app's schema; the user runs it.
- `.env.local` (gitignored) has `DATABASE_URL` and `TEST_DATABASE_URL`, both the session-mode pooler URL of the one Supabase project `poker-engine` (us-west-2), plus the two public Supabase values. That project is development-only and holds no user data; production will be a separate project whose URL never goes in `TEST_DATABASE_URL`. The direct `db.<ref>.supabase.co` host is IPv6-only and fails from this machine.
- Three Supabase dashboard settings decide how sign-up behaves and code reads none of them: Confirm email (on is the supported configuration), the password minimum (Supabase's default is six characters), and the Site URL the confirmation link returns to, which must point at the dev server for a local walk. So does the mail sender: Supabase's default sender has an hourly send limit and refuses some recipients. Their current values are unverified until the sign-up walk.
- The Postgres suite truncates the shared test schema, so two runs at once fail each other with empty reads. Run it alone; verifier fan-outs must not each run it.
- `certs/supabase-ca.crt` is Supabase's public root CA, committed on purpose. The app reads it from `<cwd>/certs`.
- `next build` and `next dev` rewrite `tsconfig.json` and `next-env.d.ts` on every start; revert both and delete `.next/` before committing. After a schema change, restart `next dev`. Start it detached on port 3001 with its log in the scratchpad; stop it before committing so it cannot rewrite again.
- Walking with the browser tools: keep the Poker tab in front (a hidden tab is throttled); the extension's synthetic clicks sometimes miss on this page, so drive the buttons from page JavaScript and read the page text between actions.
- Study scripts run with `node --experimental-strip-types scripts/<name>.ts`; relative imports inside `src/` and `test/bots/` carry explicit `.ts` extensions for that reason. A 50000-hand ladder seed takes about ten minutes, as does a 100-roll climb; run them in the background, several at a time.
- `docs/bots-design.md` is CRLF (every other doc is LF); a scripted edit that flattens it turns a small diff into the whole file. Convert back before committing.
