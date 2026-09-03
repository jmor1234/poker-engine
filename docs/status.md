# Status

Last updated 2026-09-02; `git log -1 -- docs/status.md` names the commit. Update this file whenever an increment lands. Read `overview.md` and `CLAUDE.md` first, then this.

## Where we are

The game exists end to end: engine, table, account, store (memory and Supabase Postgres), the play loop, a Next.js app with Supabase Auth and server actions, a lobby that is the ladder, a table screen with top-up and re-buy, and forty bots across eight rooms that play poker, read the seat, tilt, and bet and call their draws. 258 tests green, 29 of them against the live database. Every layer has a design doc in `docs/` that is the source of truth for its decisions.

Six browser walks so far, each cashing out to the cent and each finding the regulars playing like their blurbs. The sixth (2026-09-01, the Kitchen Table with draws in) was on the brain as of `9c258e8`; the brain shipped since (`effectiveStack`, below) has not been walked. The user does not play-test; the studies are how the game is evaluated, and a walk checks that the screen shows what the engine did.

The last session found that every number anyone had read about the bots came from a harness that reset every stack to 150 big blinds before every hand, while the game carries stacks and refills a bot only when it busts. Measured the way the game plays, a solid player was losing 24 BB/100 at the first rung and 70% of $500 rolls busted inside 2000 hands. The cause was the brain measuring its commit term and its stack cap against its own stack alone, so whoever was deeper won out of all proportion. Both now measure the effective stack (`docs/bots-design.md` section J). At the Kitchen, carrying, the same player is now +4.3 BB/100 with 11% of rolls busting and a median roll of $559.50 from $500. Every ladder number read before that fix is void; the harness can carry now and all the study scripts use it.

This session measured the loop itself. `scripts/climb-study.ts` plays a roll up the ladder from the gift the way the lobby allows it: the hero rides its stack and stands up only when short or when the roll affords the next rung. With the solid hero and a two-buy-in margin, 67% of $500 rolls are dead within 20000 hands, 57% sit at the Grind at some point, 40% at Club Level, 20% at High Society, none at Nosebleeds, and the median roll ends at $21. A roll that never leaves the Kitchen dies 59% of the time. The game tells players apart: the loose hero dies 89% of the time. The rungs order correctly. Two fixes were tested and refuted the same day: the casts are not too good (the Kitchen fish already lose 55 BB/100 between them) and the commit weight only trades death for speed. The numbers and the refutations are in `docs/bots-design.md`, "What the studies taught".

## What is proven

- Engine: textbook NLHE. Evaluator verified against the published 7,462 five-card classes. Min-raise, short all-in (including aggregation, TDA 42), side pots, dead money, odd cents. 3,000 seeded random hands regenerate byte for byte. `docs/engine-design.md`.
- Table: buy-in bounds from the spec ladder, delta-applied hand results, hand bound to session and index by `handId`, event-driven replay, and `resume`: the sitting rebuilt from a buy-in, its top-ups and its saved records through the same post-hand step `finishHand` uses. `docs/table-design.md`.
- Account: one applier for every bankroll change, monotonic UTC-day bonus, safe-integer money and time. `docs/account-design.md`.
- Store: version compare-and-set, idempotency keys per entry, same-key-different-entry refused, hand saves keyed and divergence-checked. Contract suite runs unchanged on memory and Postgres. `docs/store-design.md`, `docs/postgres-store-design.md`.
- Play: `openAccount`, `claimBonus`, `sitDown`, `topUp`, `leaveTable`, `settleHand`, `currentSession`. Retries cannot post twice; a closed sitting cannot be funded; the open sitting is derived from the ledger and records, never held by a client. `docs/play-design.md`.
- App: sign-in only (the one user is created in the Supabase dashboard); every server action authenticates with `getClaims` and rebuilds the sitting server-side; the browser sends a `HandState` to settle and nothing else money-shaped. `docs/app-design.md`, `docs/lobby-design.md`.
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
- Drizzle is not used; three tables and eight queries do not justify it. The runtime connects as the DB owner role; a least-privilege role is a deployment task. Auth stays, trimmed to sign-in only.
- Bot studies play the game: stacks carry and a busted seat re-buys the maximum (`test/bots/simulate.ts` with `carry`). The two assertion suites (`test/casts.test.ts`, `test/bots-stats.test.ts`) stay on reset stacks, where their invariants mean something and a moved band is attributable to the brain alone. A single carrying seed is noise: a seat can ride a stack it won.
- Known and shipped: a bot facing a shove for the whole effective stack has `commit` 1, the bar pins at 0.9, and it folds everything but aces. That is the brain's short-stack rule reaching deep seats through the effective stack; a person at the table can see it. It is the brain's next item after the base of the ladder is fixed.
- The climb study is the product's success metric: `node --experimental-strip-types scripts/climb-study.ts [profile] [runs] [hands] [margin]`, about ten minutes for 100 rolls of 20000 hands. Margin 1 is the lobby's own permission, 2 a careful player, a huge margin pins the hero at the Kitchen. The daily bonus is deliberately absent from it.

## Spec gaps (overview.md vs code)

- Section 5, bots as characters: one brain, forty regulars in eight rooms, five fixed per table. Tapping a bot's name shows its blurb. Still missing: rotation (eight per room, five drawn), a visible tilt cue, multiway adjustment, and art.
- Section 6, the table experience: lobby and table, text-glyph cards, top-up and re-buy, no avatars, no chip-colour art, no session stats, no bot profiles beyond the blurb tap.
- Section 7.3, review surface: the store reads exist; no screens.
- Section 8, accounts: sign-in only, no sign-up, no settings.

## What matters next

The product is one loop: start on the welcome gift, climb eight rooms on a bankroll against characters, with the tension of risking the roll to move up. The climb study now measures it. The order of the rungs is right and play matters, but two thirds of rolls die within 20000 hands without the daily bonus, and a roll of three buy-ins against this variance cannot do otherwise unless the player's edge is far larger than a bot-shaped hero's.

Two questions decide the next increment, and both are the product's rather than the brain's. First, whether the climb study should model the daily bonus: the spec plans for a roll to bust and rebuild from $50, and with the bonus the low rungs stop killing anyone who shows up, so the skill signal moves to where a roll stalls higher up. If yes, it is one parameter (hands per day) and a re-read. Second, whether the brain's residual depth effect is worth removing: two identical brains at 40 and 150 BB should be near zero against each other and the shallower loses 13 to 16 BB/100 (section J), which ratchets a losing roll down; the flat-depth sweep is its oracle, and a fix there raises every hero's survival without touching a cast. Not the casts and not the commit weight: both were tested and refuted. Then walk the table on the shipped brain, then the product gaps above.

History, if a number is ever needed: the pre-retune casts are at `61e5ea6`, the pre-draws brain at `5caaece`, the equal-stack brain at `9c258e8`; the superseded ladder tables are in the git history of `docs/bots-design.md` before the consolidation that followed `0003352`. The Kitchen-only bankroll study the climb study replaced is at `09fc1a6`.

## Practicalities

- The app and the test suite share one database but not one schema. The app connects with `search_path=app` (a constant in `app/store.ts`); the suite connects with the default `public`, where its `test_database_marker` lives. `npm run db:schema:app -- --schema app` creates and applies the app's schema; the user runs it.
- `.env.local` (gitignored) has `DATABASE_URL` and `TEST_DATABASE_URL`, both the session-mode pooler URL of the one Supabase project `poker-engine` (us-west-2), plus the two public Supabase values. That project is development-only and holds no user data; production will be a separate project whose URL never goes in `TEST_DATABASE_URL`. The direct `db.<ref>.supabase.co` host is IPv6-only and fails from this machine.
- `certs/supabase-ca.crt` is Supabase's public root CA, committed on purpose. The app reads it from `<cwd>/certs`.
- `next build` and `next dev` rewrite `tsconfig.json` and `next-env.d.ts` on every start; revert both and delete `.next/` before committing. After a schema change, restart `next dev`. Start it detached on port 3001 with its log in the scratchpad; stop it before committing so it cannot rewrite again.
- Walking with the browser tools: keep the Poker tab in front (a hidden tab is throttled); the extension's synthetic clicks sometimes miss on this page, so drive the buttons from page JavaScript and read the page text between actions.
- Study scripts run with `node --experimental-strip-types scripts/<name>.ts`; relative imports inside `src/` and `test/bots/` carry explicit `.ts` extensions for that reason. A 50000-hand ladder seed takes about ten minutes, as does a 100-roll climb; run them in the background, several at a time.
- `docs/bots-design.md` is CRLF (every other doc is LF); a scripted edit that flattens it turns a small diff into the whole file. Convert back before committing.
