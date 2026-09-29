# Status

Last updated 2026-09-29; `git log -1 -- docs/status.md` names the commit. Update this file whenever an increment lands. Read `overview.md` and `CLAUDE.md` first, then this.

## Where we are

The game exists end to end: engine, table, account, store (memory and Supabase Postgres), the play loop, hand history, a Next.js app with Supabase Auth and server actions, a lobby that is the ladder plus a Sit & Go group, a table screen with top-up, re-buy and Refill, and a tournament table and placement screen on the same layer. Fifty-four cash-table bots across eight rooms (five fixed per room below Whale Waters, twelve drawn five at a sitting at Whale Waters and the Nosebleeds) and three sit-and-go tables borrowing those same casts, all on one decision brain. 409 tests green (`npm test`). Every layer has a design doc in `docs/` that is the source of truth for its decisions; this file tracks build order, deployment and open questions, not decisions already written there. Every cash screen has been walked in a browser to the cent; the tournament screen has been played through to a win by the user, not yet walked deliberately, see What matters next. The user's own hand history, read with `scripts/hands-study.ts`, is the oracle that has found every brain leak so far; a study reproduces what the hands show, then measures the fix.

## What is proven

- Engine: textbook NLHE, including heads-up (the button posts the small blind, acts first preflop and last postflop, for the sit-and-go's endgame). Evaluator verified against the published 7,462 five-card classes. Min-raise, short all-in (TDA 42), side pots, dead money, odd cents. 3,000 seeded random hands regenerate byte for byte. `docs/engine-design.md`.
- Table: cash sittings (buy-in bounds, delta-applied results, `resume`) and tournament sittings (blind levels, no refill, seat removal, placement and prize) on the same functions, branching on `session.table.sng`. `docs/table-design.md`, `docs/tournament-design.md`.
- Account: one applier for every bankroll change, monotonic UTC-day bonus, safe-integer money and time. `docs/account-design.md`.
- Store: version compare-and-set, idempotency keys per entry, hand saves keyed and divergence-checked. Contract suite runs unchanged on memory and Postgres. `docs/store-design.md`, `docs/postgres-store-design.md`.
- Play: `openAccount`, `claimBonus`, `sitDown`, `topUp`, `leaveTable`, `settleHand`, `currentSession`; retries cannot post twice, the open sitting is derived from the ledger and records, never held by a client. `docs/play-design.md`.
- App: sign-up and sign-in, email and password; every server action authenticates with `getClaims` and rebuilds the sitting server-side. `docs/app-design.md`, `docs/lobby-design.md`.
- Bots: one brain (`src/bots/decide.ts`), nine knobs, fifty-four regulars (a fixed five in each of the six lower rooms, twelve drawn five at a time at Whale Waters and the Nosebleeds). Postflop a hand is graded by relative strength against what each opponent's actions represent; preflop is Chen, plus, under twenty big blinds, an all-in call priced by equity and a raise sized to a shove. Reads over the sitting set range and bluff target. The river and turn are exempt from the commitment term and stack cap (no streets left to protect); the preflop bar widens as the table empties. `whim`, the ninth knob, puts human noise around each character's line (a close decision flipping, a bluff-raise, a junk open when deep, a looser or tighter stretch with no loss behind it) without touching any rule beneath. `docs/bots-design.md`.

## Decisions worth knowing before touching anything

- The client is trusted for a hand's outcome; the record holds the seed and every event, so replay-and-compare and server-held cards can be added without changing the record shape. v1 posture: play chips, one user, no adversary.
- The server owns the sitting; one open sitting per account, cash and tournament alike (`sitDown` refuses a second), so one table at a time; one tab per sitting, since two tabs deal the same hand index and the second to settle is discarded (money safe, the hand lost). Multi-tabling was raised 2026-09-28 and declined for now: it changes the one-sitting invariant the ledger and resume rely on; the client supplies each hand's seed, the server supplies the clock.
- The join entry names the table (`ledger.table_id`), cash or tournament; `currentSession` and `tableById` look both `LADDER` and `TOURNAMENTS` up. Deploy order is schema first, code second.
- Top-ups are keyed `<sid>:add:<move>`; a tournament sitting refuses `addChips` outright (no top-up, no re-buy). Every action re-reads the whole ledger and refolds the sitting's records.
- Drizzle is not used; three tables and eight queries do not justify it. The runtime connects as the DB owner role; a least-privilege role is a deployment task.
- Bot studies play the game: stacks carry and a busted seat re-buys the maximum. The two assertion suites stay on reset stacks, where their invariants mean something. A single carrying seed is noise.
- The climb study is the product's success metric: `node --experimental-strip-types scripts/climb-study.ts [profile] [runs] [hands] [margin] [hands per day]`.

## Spec gaps (overview.md vs code)

- Section 5, bots as characters: one brain, fifty-four cash regulars in eight rooms. Rotation shipped at the top two rooms (Whale Waters and the Nosebleeds draw five of twelve); the six rooms below still seat a fixed five. Still missing: a visible tilt cue (considered and rejected, see What matters next) and multiway adjustment everywhere.
- Section 6, table experience: cash and tournament tables both built to the design system (`app/ui.css`). No avatar animation or reactions, no session stats beyond the leave summary, no settings.
- Section 7.3, review surface: session review with replay and per-bot history pages are both still unbuilt; the store already has what they would read.
- Section 8, accounts: sign-up and sign-in exist and are walked, no settings.
- Tournaments (overview section 11): shipped as winner-take-all sit-and-go, three tables. See Live and Record.

## Live

The game is deployed: https://poker-engine-iota.vercel.app, Vercel project `poker-engine` on team `j-s`, Node 24. Code lives at https://github.com/jmor1234/poker-engine (private); Vercel is connected to it (`vercel git connect`), so a push to `main` deploys production. On 2026-09-18 a push (`0a9d3ab`, 15:36 UTC) did not trigger a deploy; `vercel --prod` from the CLI deployed it manually about 15:50 UTC. A cold session should check `vercel ls --prod` against `git log` after pushing rather than assume the push deployed; `vercel deploy --prod --yes --scope j-s` from a clean tree is the fallback. It points at the existing Supabase project's `app` schema (a separate production project and a least-privilege role are still owed, see What matters next). Three production env vars are set in Vercel (`DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`); `.vercelignore` keeps `.env*`, `art/`, tests, scripts and docs off every upload; the CA file ships through `outputFileTracingIncludes`. Supabase Auth's Site URL and redirect list point at the live app, so any friend's sign-up confirmation lands there. Chips can be handed to an account with `scripts/gift.ts`.

## Record

**The live record starts 2026-09-25.** Account `79e88d3e` holds only what the user has played since the history was last cleared: bankroll $165,475.00 carried over to the cent (welcome $500 plus `gift:2026-09-25-clean-history-carryover`), zero hands at the start. Every assessment reads the whole history; there is no mark to filter by. The account was cleared twice at the user's request, each time after checking no sitting was open and after backing the rows up as JSON outside the repo, where nothing reads them: 2026-09-22 (2,783 hands, the whole development history, to `Desktop/workspace/poker-backup-2026-09-22/`; re-seeded at $50,000 and topped up to $100,000 granted) and 2026-09-25 (382 hands on the current brain, $66,100 run up to $165,475, to `Desktop/workspace/poker-backup-2026-09-25/`). The marks below are the record of how the brain got here and bound no live hands.

The bankroll marks that bound each brain state, account `79e88d3e` unless noted:

| Mark | Time | Bankroll | Hands | Ledger v | What changed |
|---|---|---|---|---|---|
| Pre-river baseline | 2026-09-15 20:14 EDT | $109,832.50 | 651 | - | last hand on the brain with the river commitment term and cap |
| Restoration ("the real game starts here") | 2026-09-16 20:49 UTC | $108,832.50 | 910 | 147 | river fix (`100ef24`) confirmed by a deliberate stress test; test losses restored by two gift entries |
| Turn build | 2026-09-17 17:20 UTC | $329,832.50 | 1,419 | 186 | `d833c6e` live: commitment/cap exemption extended from the river to the turn |
| Shover / current brain | 2026-09-18 ~15:50 UTC (snapshot 15:47) | $36,057.50 | 2,109 (none tournament) | 261 | `0a9d3ab` live, manual deploy (see Live): preflop shove pricing, short-handed widening, shove sizing; sit-and-go shipped the same window |
| The whim | 2026-09-18 23:51 UTC (auto-deployed, `519c790`) | $107,532.50 | 2527 | 286 | a ninth knob, `whim`, and four plays in `decide.ts` and `mood.ts` (a marginal decision flipping, a bluff-raise, a whim open, a gear change with no loss behind it), plan values as authored; entropy rises everywhere, most at the Kitchen; a coarse three-seed ladder read a leak, two retunes tried against it were reverted (three seeds could not judge them), a properly paired six-seed re-measurement found no rung past two standard errors for the solid hero; shipped at the authored values, the paired study being the bar |

**River.** The user's hand history found most river bets winning uncalled; the fix removed the commitment term and stack cap on the river alone, since no street is left to protect. Numbers and the oracle are in `docs/bots-design.md` section K, "The river bettor", and section C.

**Turn.** The same pattern moved one street left: the user profited from uncalled turn bets, the `PRESSURE` oracle isolated it against `STATION`, and the fix extended the river exemption (`late = board.length >= 4`). Numbers in `docs/bots-design.md` section K, "The pressure bettor".

**Turn build, assessed on the user's hands.** 591 hands after the turn mark, 398 at the Nosebleeds (net -$284,900) and 193 at Whale Waters (+$30,025). The turn closed on a human as on the oracle: 0 of 28 turn bets at the Nosebleeds won uncalled against 23 of 29 before, and 2 of 52 bot calls of the user's bets were below pot odds. The losses were 21 showdowns where the user made the last bet into a made hand: the room catching the style, not a leak.

**History speed.** Nine seconds to open History was one query per session counting every hand client-side; `Store.tallies` now counts and sums per session in one grouped query (`f79ec32`).

**Sit-and-go.** Shipped in four commits. The first study run failed on reliability (a tournament could stall forever at a held last level, fixed by blinds that keep doubling) and on win rate, closed by the shover fix below. Full numbers in `docs/tournament-design.md`.

**The shover.** Three preflop rules in `src/bots/decide.ts`: a short-stack all-in call priced by equity instead of Chen's commitment term, the preflop bar widened as the table empties, a short stack's raise sized to a shove. Closed the sit-and-go's reliability bar everywhere and lifted the solid hero from 0 to 4 percent of tournaments to 21 at the Grind, 16 at the Vault and 12.5 at the Nosebleeds; the top two sit under one in six because that hero is an average cash profile and those casts beat it in the cash rooms too, so the bar was mis-set there, not missed. The maniac's edge over baseline is inside two standard errors. Numbers in `docs/bots-design.md` section K, "The shover", and `docs/tournament-design.md`.

**The whim.** The user asked for less on-rails play: a ninth profile knob, `whim`, authored on all 54 cast members from their blurbs (0.02 for the by-the-book characters to 0.25 for the erratic ones, room means 0.13 at the Kitchen to 0.06 at the Nosebleeds), and four plays in `decide.ts` and `mood.ts`: a marginal call-or-fold or raise-or-call going the other way, a bluff-raise facing a bet with nothing, an opening raise with a hand just under the bar, and a gear change, a stretch of looser or tighter play with no loss behind it. Every rule beneath is untouched; a whim-0 profile draws no rng, so the studies' heroes and the spot tests are unchanged. Decisions that could go another way rose from 16 to 20 percent at the Kitchen and 7 to 10.5 at the Nosebleeds. A three-seed ladder read raised a false alarm (unpaired spread, cards masquerading as effect); two retunes made against it were reverted, and the paired six-seed study found no rung past two standard errors for the solid hero, the bottom four rooms leaning about 24 BB/100 softer at 1.7 SE. Shipped at the authored values. Numbers in `docs/bots-design.md` section K, "The whim".

## Ideas on the shelf

- Private tables with a friend (raised 2026-09-05, parked by the user). The largest change since the engine: the server runs the hand and paces bot think times, each browser sees only its own cards over a real-time channel, a turn clock folds someone who walks away, a pot moves between two ledgers atomically, and the sitting becomes a room that outlives either player, breaking the hero-is-seat-0 assumption through the store, play layer and app. Needs a deployment of its own. Highest tier: money across accounts and concurrency at once.
- Rotation below Whale Waters: the six rooms below still seat a fixed five; growing them to a drawn pool (the same mechanism as the top two, `src/bots/cast.ts`) is a later increment if wanted.

## What matters next

1. The user plays hard on the clean record, cash and tournament, one table at a time. The next assessment reads the whole history with `scripts/hands-study.ts` (bundle it fresh first: a stale bundle predates the fourteen newer regulars and prints their ids instead of names), tournament hands included; it groups by `tableId`, so the three `sng-` tables show as their own rooms. A tournament-specific read would need placement and prize, which live on the session's `cashOut`; a possible follow-up, not a task.
2. A deliberate walk is still owed for the tournament screen (level line, forfeit guard, placement summary), the Refill pill and the two copy buttons. The user has played a tournament to a win and used the table daily with nothing reported, so this is confirmation, not a known gap.
3. The deployment still owes a separate production Supabase project and a least-privilege database role.
4. Bots: nothing changes without the user's hands. Open questions, one sentence each with the oracle that would decide it: the flop's folds ahead of pot odds, 43 to 47 percent by the coarse measure (oracle: a flop-focused pattern, not yet built); the preflop call priced against a uniform-random range rather than a read one (oracle: `TIGHT_SHOVE`, a selective shove pattern named in `docs/bots-design.md` section C, not yet built); bet size as a tell, which the brain does not read at all today: size sets the price and the stack share, never the read (oracle: a sized-bet pattern; the user asked 2026-09-18 that this be judged on net benefit from first principles, so it ships only if his hands show size being used as a weapon, the oracle measures what it costs the room, and the gain outweighs the complexity with personality intact); showdown memory, cut in the reads work (`docs/bots-design.md` section K). None are built until the user's hand history shows a player using them.
5. The whim is live. Its own read from the user's hands: do the rooms feel less on rails, and does any character read as broken rather than erratic; the variance study is the number, `scripts/variance-study.ts`.

Process, learned the hard way this week: carrying studies are slow, about 25 minutes per room at 20000 hands and six seeds; time one room with one seed before promising a wall clock, run rooms as separate processes at most four at a time and below normal priority, and answer a yes-or-no question with a coarse pass before the full grid. A change to the brain goes: oracle first, variants run side by side (worktrees, in parallel), the one structural edit that wins, then the cash ladder rechecked so nothing else moved.

## Practicalities

- The app and the test suite share one database but not one schema. The app connects with `search_path=app` (a constant in `app/store.ts`); the suite connects with the default `public`, where its `test_database_marker` lives. `npm run db:schema:app -- --schema app` creates and applies the app's schema; the user runs it.
- `.env.local` (gitignored) has `DATABASE_URL` and `TEST_DATABASE_URL`, both the session-mode pooler URL of the one Supabase project `poker-engine` (us-west-2), plus the two public Supabase values. That project is development-only and holds two accounts, both the user's; production will be a separate project whose URL never goes in `TEST_DATABASE_URL`. The direct `db.<ref>.supabase.co` host is IPv6-only and fails from this machine.
- Three Supabase dashboard settings decide how sign-up behaves and code reads none of them: Confirm email (on is the supported configuration), the password minimum (Supabase's default is six characters), and the Site URL the confirmation link returns to.
- The Postgres suite truncates the shared test schema, so two runs at once fail each other; run it alone, and verifier fan-outs must not each run it.
- `certs/supabase-ca.crt` is Supabase's public root CA, committed on purpose. The app reads it from `<cwd>/certs`.
- `next build` and `next dev` rewrite `tsconfig.json` and `next-env.d.ts` on every start; revert both and delete `.next/` before committing. After a schema change, restart `next dev`. Start it detached on port 3001 with its log in the scratchpad; stop it before committing so it cannot rewrite again.
- Walking with the browser tools: keep the Poker tab in front (a hidden tab is throttled); the extension's synthetic clicks sometimes miss on this page, so drive the buttons from page JavaScript and read the page text between actions.
- Study scripts run with `node --experimental-strip-types scripts/<name>.ts`; relative imports inside `src/` and `test/bots/` carry explicit `.ts` extensions for that reason. Run long ones in the background, at most four at a time at below-normal priority.
- `docs/bots-design.md` is CRLF (every other doc is LF); a scripted edit that flattens it turns a small diff into the whole file. Convert back before committing.
