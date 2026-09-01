# Bots design: one brain, forty regulars

## Purpose

The first walk found the table right and the bots wrong: they stack off 150 big blinds preflop with one pair, re-raise each other to $81 with nothing, and bet $8.33. This increment makes the baseline play poker and gives the Kitchen Table its five regulars, each a readable character. Overview section 5 is the spec; this is its first, smallest realisation.

## What matters

1. A bot's decision must answer to the price and to its stack. Folding a weak hand to a raise, and not putting a whole stack in with a medium one, are the two behaviours whose absence made the walk absurd.
2. A hand is worth what the hole cards add to the board, never what the board holds by itself.
3. Sizes must look like a person chose them.
4. Characters must be real in the play: a blurb says "calls too much" and the stats prove it.
5. The engine stays pure and `decide(profile, view, rng)` keeps its signature.

## The baseline

One function, `src/bots/decide.ts`. The constants below are the tuned values; the spot tests in `test/bots.test.ts` are the oracle, and the constants move to them, never the reverse.

### A. Strength, 0..1, from the hole cards

`strength(view)` grades the hand, and only the part of it the hole cards made.

- A five-card board that already beats or matches the hand (`evaluate(board) >= evaluate(hole + board)`) is worth 0.15: the hole cards add nothing. 2-3 on 9-8-7-6-5 folds to a bet.
- A pair or two pair the board holds by itself is worth 0.15 as well. 7-2 on 8-8-3 is nothing, A-K on 8-8-3-3 is nothing, 8-2 on 8-8-3 is trips and A-K on K-8-5 is top pair; a set on a paired board still plays.
- Trips, a full house or quads the board holds by itself are worth the kicker the hole cards play, `0.5 + 0.4 * (kicker - 2) / 12`: an ace beside board quads is 0.9 and a deuce is the floor at 0.5. A house uses all five board cards, so no kicker plays and the hand is nothing.
- Two pair where the hole made only one of them is graded as that pair alone, with the other hole card as its kicker: A-8 on 8-3-3 is top pair, top kicker, not two pair.
- A pair is graded against the board's ranks with their duplicates kept, so a pair of fives on 8-8-5 is bottom pair rather than the board's second card, and a pocket pair on a paired board still lands in its own category.
- A pocket pair has no kicker of its own: the board never lends it one, and over the board it grades in its own band above top pair, `0.70 + (rank - 2) / 12 * 0.05`. A-A beats K-K beats Q-Q on the same board, aces reach 0.75 and are exempt from the stack cap, and every overpair beats top pair with any kicker.
- Otherwise: high card 0.15; one pair 0.4 below the board's top card, 0.5 on the board's second card, 0.65 on top pair, each plus a kicker tie-break up to 0.05; two pair 0.75; trips 0.82; straight 0.88; flush 0.92; full house 0.97; quads 0.98; straight flush 0.99. No draw bonus and no multiway discount yet.

### B. Preflop resolution

Preflop strength is Bill Chen's published score over 20, floored at 0, plus a tie-break of `((lo - 2) / 12 * 0.9 + (suited ? 0.1 : 0)) / 100` Chen points, where `lo` is the lower card's rank. The tie-break is always under one point, so it orders hands inside a Chen step without ever reordering the steps themselves: K-Qo beats T-9s, both of which are eight points, and neither reaches J-Ts at nine. The `chen()` export stays the published integer and its test stays exact.

### C. Price, commitment, and the bar

Read from the view: `me = view.seats[view.seat]`, `toCall = legal.call ? legal.call.to - me.streetCommitted : 0`.

- `price = toCall / (view.pot + toCall)`. `view.pot` already includes the bet being faced, so a pot-sized bet is a price of one third.
- `commit = toCall / me.stack`, against the remaining stack.

```
raw      = 0.395 - 0.28 * looseness + 0.2 * price * (1 - stickiness) + 1.15 * commit
bar      = min(raw, 0.9)
raiseBar = bar + 0.016 preflop, bar + 0.15 postflop
```

The bound is what makes the price weight safe to raise. Without it a shove sends the bar past every hand in the deck and the brain folds a flush to a bet it should never fold; with it, a hand of 0.92 or better continues for any price, and everything below still has to answer to the price. Under the bound, price does real work: at a half-pot bet the sticky end of the cast and the price-sensitive end differ by about a tenth of the scale, enough to fold one and call the other with the same hand.

Preflop the raise margin is one small step rather than 0.15, because Chen is already a raise-or-fold scale: Doyle raises the whole range he plays, and only Rita's bottom Chen point is a call. The window that does both is roughly 0.013 to 0.019. Move `BASE` or `BASE_LOOSENESS` and this margin has to be re-derived.

Preflop the bar is quantized by Chen, so the five profiles are placed one Chen point apart: they open at Chen 8, 6, 5, 4 and 3, which is 11%, 26%, 43%, 52% and 67% of dealt hands before anyone folds to a raise. `looseness` 0.1, 0.4, 0.55, 0.7, 0.95 puts `20 * base` inside (7,8], (5,6], (4,5], (3,4] and (2,3]. Two profiles inside the same interval are the same preflop bot.

- `s >= raiseBar` and `rng.next() < aggression`: raise or bet, unless the stack cap refuses the size.
- `s < raiseBar`, nothing to call, and the bluff fires: bet (below).
- `s < bar`: check if free, else fold.
- Otherwise check or call.

### D. The stack cap

On every street, and on the bot's own bets and raises as well as its calls: a bot may not cross 40% of the stack it started the hand with. Exempt above 0.65 preflop (Q-Q and better) and 0.75 postflop (two pair and better). The depth gate and the cap both measure the starting stack (`stack + handCommitted`), so a bot cannot fall out of the gate mid-hand into a dead band, and a bot under 20 big blinds deep is not capped at all.

Two escapes keep the cap from becoming a fold button. A call priced at 0.15 or better (six to one) is never refused by it. And a bot already past the cap is not folded by it for a further call at any price: the cap gates crossing, not staying.

### E. Bluffs

Postflop, nothing to call, at most two opponents whose status is still `active` (a folded seat is not someone to bluff), and a hand under the raise bar: bet with probability `bluff`. The size is `min(two thirds of the pot, 40% of the remaining stack)`, snapped, and never promoted to all in. A bluff never fires into a bet, never preflop, and never past the stack cap.

### F. Sizes and timing

- Preflop open: 3 BB plus 1 BB per limper. Facing a raise: 3x `currentBet`.
- Postflop bet: two thirds of the pot. Raise: 2.5x `currentBet`.
- Snap to the nearest 0.5 BB, `Math.round` to integer cents, clamp to the legal range. A value size above 80% of the stack becomes the legal max, because a person shoves rather than leaving crumbs; a bluff is never promoted that way.
- `thinkMs = 400 + 1200 * pace + rng.int(300)`, plus `rng.int(3000 * pace)` when the decision is marginal (`|strength - bar| < 0.08` or `|strength - raiseBar| < 0.08`). One knob drives both speed and tanking; the client already waits on `thinkMs`.

## Profiles

```ts
interface Profile {
  id: string;
  looseness: number;   // range width preflop
  aggression: number;  // raise vs call above the bar
  bluff: number;       // probability of betting a weak hand when checked to
  stickiness: number;  // how little the price moves the bar
  pace: number;        // 0 snap, 1 slow and tanky
  position: number;    // how much the seat moves the bar (G)
  tilt: number;        // how hard and how long a big loss shifts play (H)
}
```

All seven in `[0, 1]`, all required; `validateProfile` iterates every knob (finite and in range).

## The Kitchen Table cast

`src/bots/cast.ts`: the five regulars with a name, a one-line blurb, and a profile that agrees with it. It later grew a cast per rung; see "The ladder's casts".

Bot ids are persisted identity: they sit in every saved hand record and `resume` refuses a record whose seat ids differ. They stay exactly `bot-mel`, `bot-doyle`, `bot-rita`, `bot-sam`, `bot-yuki`, and a test pins the list. Changing one is a migration, not an edit.

| Name | Blurb | looseness | aggression | bluff | stickiness | pace |
|---|---|---|---|---|---|---|
| Mel | Folds all night and shows you aces when she finally plays. | 0.1 | 0.3 | 0.0 | 0.25 | 0.35 |
| Doyle | Raises when he plays and plays only what he can raise. | 0.4 | 0.7 | 0.1 | 0.5 | 0.45 |
| Rita | Solid, patient, hard to read. | 0.55 | 0.5 | 0.08 | 0.62 | 0.6 |
| Sam | Will call you down with anything that touched the board. | 0.7 | 0.15 | 0.03 | 0.78 | 0.15 |
| Yuki | Bets, bets again, and sometimes has it. | 0.95 | 0.65 | 0.75 | 0.65 | 0.2 |

Sam's stickiness is under 0.9 and Yuki's looseness is 0.95 rather than 0.85 because a price weight of 0.2 pulls harder than a tenth of looseness: at 0.9 against Yuki's stickiness, Sam ends up the looser of the two facing a big bet, which is not what the blurbs say. The gap in looseness covers the gap stickiness can open.

## Tests, with oracles the code does not own

- Chen against its published values, before scaling: A-A 20, K-K 16, Q-Q 14, A-Ks 12, A-Ko 10, J-Ts 9, 7-2o −1, and a few more transcribed from the published rule.
- Hand-authored spots through `start`/`play`/`playerView`, every cast member unless named. Folds: 7-2o facing a 3-bet; 8-8 facing a 150 BB shove; Mel with K-high facing a pot bet; bottom pair facing a shove; 7-2 on 8-8-3 facing a bet; A-K on 8-8-3-3 facing a turn bet; 2-3 on a board straight facing a river bet. Calls: A-A and K-K facing a 4-bet; an overpair facing a fifth-pot flop bet; a set facing a pot-sized turn shove; aces full facing a shove for the effective stack; a flush facing a half-pot river bet and again facing an all-in for the effective stack; A-2 beside board quads facing a bet; Sam with bottom pair facing a half-pot bet; trip eights on 8-8-3.
- Strength spots for A and B directly: the board-made cases above, the overpair ordering (A-A over K-K over Q-Q over top pair with any kicker, on the same board), a pocket pair graded the same beside a king and beside an eight, the tie-break ordering inside and across Chen points (8-5s over 7-5o, four points each with the same low card).
- Knobs are live, not decoration: two profiles differing only in stickiness (0.1 and 0.9) split a big price on a medium hand, one folding and one calling; `thinkMs` for pace 1 beats pace 0 over 50 seeds and spreads wider on a marginal spot than a clear one.
- Sizes: an open with no limpers is 3 BB, into two limpers 5 BB, a 3-bet is 3x the open, and a bet into a 700-cent pot is 450, two thirds snapped to the half blind.
- Bluff guards: five-handed and checked to on the flop with air, nobody bets on any of 50 seeds; nobody bets preflop. Every bluff that does fire is at most two thirds of the pot and at most 40% of the remaining stack, and never the legal max while the legal max is above that.
- The stack cap, behaviourally: a deep bot already past the cap calls a further bet it is priced in for; a call at six to one crosses the cap; the same hand folds to a raise that would cross it at a worse price, where the bar alone would have continued; aces in that spot call.
- Structural, in the random legality loop: every emitted size is integer cents and either snapped or the legal min or max; no decision crosses the stack cap unless the hand, the depth, the price or a crossing already made excuses it.
- `scripts/bot-stats.ts` over the harness in `test/bots/simulate.ts`: the cast plus one extra seat play N seeded hands with `decide` for every seat, on two rng streams (one deals, one decides), and print per-profile VPIP, PFR, preflop all-in rate and showdown rate. This is the tuning tool; its absolute numbers are read, not asserted.
- `test/bots-stats.test.ts` runs the same harness for 1500 hands, lazily on the first test that asks, and asserts the contract a retune must keep: VPIP inside Mel 3..20%, Doyle 10..30%, Rita 18..38%, Sam 32..60%, Yuki 42..72%; VPIP strictly ordered Mel < Doyle < Rita < Sam < Yuki; PFR/VPIP at least 0.5 for Doyle and Yuki and at most 0.35 for Sam; preflop all-in under 1% each at 150 BB; Sam's showdown rate the highest of the cast.
- `test/table.test.ts` and `test/play.test.ts` bust bots to exercise refills; those spots use `randomAction` with a think time drawn from the same rng, so replay still has the `thinkMs` channel to reproduce.

## Tilt and position

The second walk found the regulars right and flat: nobody cares where they sit, and losing a big pot changes nothing. Overview section 5 names both. Each is one knob over the same brain, and `decide(profile, view, rng)` keeps its signature. Sections A to F are shipped and pinned by their spots; nothing here re-derives them. Position ships first and its stats are read before tilt starts, so no delta is ever diagnosed for two causes.

### G. Position

The shift applies only to the opening decision of a street, when no raise is faced (`currentBet === bigBlind` preflop, `currentBet === 0` postflop): the view records nobody's earlier action, so seat order is only a true count of who is still to act before anyone has raised. Later in a street the seat is ignored; the doc says so, so nobody later "fixes" the count against a view that cannot supply it.

`behind` is the number of opponents whose status is `active` and who sit clockwise after this seat up to and including the last seat to act: the button postflop, the big blind preflop (`(button + 2) % n`; the app is six-max and the engine's heads-up blind order is not modelled here). The gate is inside `behind`, which returns 0 once a raise is faced, so the term is one expression and the rule lives in one place.

It is normalised by the opponents dealt in, `max(1, seats - 1)`, not by the opponents still active: so it is 0 when closing the action and 1 when nobody has folded and everybody is still to act. Normalising by the live count would put every seat that is folded around to back at the full point, because then every remaining opponent is behind you, and the button would open as tight as the first seat. The constant denominator is what makes the term a seat measure.

```
raw += POSITION_WEIGHT * position * behind / max(1, seats - 1)   (opening decision only)
bar  = min(raw, BAR_CAP)                                          (unchanged, and after the shift)
POSITION_WEIGHT = 0.05
```

The term sits inside the cap: a hand of 0.92 or better still continues for any price from any seat. `raiseBar` moves with `bar`, as before. The stack cap and the bluff are untouched. It is one line applied identically on both streets.

One Chen point at most, which is what makes it visible preflop. The shift is continuous but Chen is not, so what a seat is worth depends on where the bar already sits inside its point. The bar includes the price and the commitment of calling the blind, about 1.1 Chen points on top of `20 x base` (Mel 7.34, Doyle 5.66, Rita 4.82, Sam 3.46, Yuki 2.10), so Doyle really opens Chen 7 from a seat with no shift and Chen 8 under a shift of more than 0.24 of a point. In practice a full shift moves a profile one point tighter from every seat outside the blinds, where the cheaper price gives the point back, and a profile at zero opens the same range from every seat. That is the point of the knob: at the bottom of the ladder ignoring position is a flaw, and the ladder retune left Kitchen with only Mel reading the seat at all.

Knob `position` in `[0, 1]`: 0 never looks at the seat, 1 the full point.

### H. Tilt

Tilt is state between hands, so it lives outside `decide` and outside the profile: a `Mood` per bot, a plain `number`, the hands of tilt remaining. Two pure functions in `src/bots/mood.ts`:

- `afterHand(profiles, moods, state)`: one call over a completed `HandState`, returning the next moods. `profiles` and `moods` are in the same seat order as `state.seats`, and a seat with no profile never tilts, which is how the hero's seat 0 is passed. Each seat's loss is its stack in `events[0]` (`handStarted.setup.seats[i].stack`) minus its stack now, 0 when it won. A loss of `TILT_LOSS_BB = 25` big blinds or more sets the mood to `round(TILT_HANDS * profile.tilt)` with `TILT_HANDS = 6`; otherwise `max(0, mood - 1)`. A new big loss while hot restarts the count, never stacks it.
- `inMood(profile, mood)`: the profile `decide` is given. At 0 it is the profile itself, the same object. Above 0, looseness and aggression rise by `TILT_SHIFT * profile.tilt` with `TILT_SHIFT = 0.25` and pace falls by half of that, every knob clamped to `[0, 1]` and the result passed through `validateProfile`, the one place the invariant lives. Looser, angrier, faster, for a few hands, then back.

At `tilt` 1 the shift is worth 1.4 Chen points, more than position takes away, so a tilted Mel opens hands she never plays. Looseness clamps at one, so Yuki, already at 0.95, gets almost none of that width and takes her tilt in aggression and speed instead. `decide` never sees the mood. The contract lives at the one place the profiles array is built for `step` (`Table.tsx`, and `simulate.ts` for the harness): map the cast through `inMood` before every decision, call `afterHand` once per completed hand, keyed by `handId` beside the settle so a re-fired effect cannot count a hand twice. The moods are a ref reset by an effect keyed on the session id, like the blurb, so a bust-and-re-sit starts cold. A refresh forgets them, and a settle that fails and is recovered by re-reading keeps the mood the lost hand set; both acceptable: nothing about a mood is money. The settle is dispatched before the moods advance, so the money move never waits on bot state. If server-side hand verification is ever built it will need the bots' inputs including mood; that is noted under "Not yet".

No visible cue this increment. Faster actions and wider play are the read; the walk decides whether a cue is needed.

Knob `tilt` in `[0, 1]`: 0 never tilts, 1 tilts hard and long.

### Cast values

| Name | position | tilt |
|---|---|---|
| Mel | 0.8 | 0.6 |
| Doyle | 0.1 | 0.3 |
| Rita | 0.45 | 0.1 |
| Sam | 0.05 | 0.4 |
| Yuki | 0.05 | 1.0 |

Position is a new dimension of play, and it costs the tight end of the cast range they never had to spare: with no shift Mel plays about 5.8% of hands against what was a 5% band floor, and Doyle at a full point sat on his 12% floor. Turning the knob down until the old floors held (Mel 0.2, Doyle 0.35) made the rock read the seat less than the maniac, which is the knob lying. So the floors moved with the increment, deliberately and here: Mel 3%, Doyle 10%. The bands still forbid drift; they were re-derived once, for a cause the doc names. The ladder retune later dropped everyone but Mel toward zero, because Kitchen is the room where nobody reads the seat; Kitchen's VPIPs rose inside the same bands and the bands did not move again.

Rita is the one who does not tilt; Yuki does nothing else; Mel tilting is the one surprise the table can offer, and rare, because she rarely loses a big pot.

### Tests

Both knobs are required, so every `Profile` literal (the cast, the harness guest, the spots) names them, `PROFILE_KNOBS` lists them, and the knob test pins the list's contents from the export rather than a copy. The spot helper `everyone()` zeroes `position`, so those spots are pinned to the oracle they were; spots that iterate `CAST` directly take the live shift and move when a cast value moves. A legacy spot that flips anyway is a constant to re-derive, never a spot to relax.

- Position: `behind` on hand-authored seats, six handed: first to act preflop has five behind, the big blind zero, the button zero postflop, folded and all-in seats not counted, and nothing counted once a raise is faced. Doyle's knobs with `position` 1 fold K-Jo (Chen 7, the top of the range he opens) first to act where the same knobs with `position` 0 play it: that contrast is the assertion. The spot names the shift explicitly because Doyle's own position is 0.1 since the ladder retune. That he still opens it folded around in the small blind is a plain sanity check and not a second contrast, because a bot with no shift opens there too.
- Tilt: `afterHand` with a loss under 25 BB leaves a cold mood cold and counts a hot one down; at 25 BB sets `round(6 * tilt)`, 0 for `tilt` 0; a second big loss restarts rather than adds; a winner is never tilted. `inMood` at 0 returns the same object; hot at `tilt` 1 is looseness and aggression +0.25 clamped, pace down 0.125, and the output passes `validateProfile` over a grid including pace 0 and looseness 1. Behaviourally: a hot Mel calls K-Jo in the small blind of a limped pot where the cold Mel folds it, with `position` zeroed on both, because Mel's seat shift is worth more than her tilt and the seat is not what that spot is about.
- The random legality loop runs with a `position` 1 profile and a hot cast member among its profiles, so the shifted bar and the mood branch carry the same structural assertions as everything else.
- The harness carries moods, so the cast table describes the bots as they play, and prints a `tilted` column (fraction of hands played hot), read and not asserted. The bands in `test/bots-stats.test.ts` must not break: they do not prove position or tilt works, the spots do, but if either breaks a band or the ordering, `POSITION_WEIGHT`, the tilt constants or the cast values move first; a band moves only with a written reason, as the position floors did. Stats are read after position lands and again after tilt.

## The ladder's casts

The lobby made the ladder real and left every rung seating the same five regulars, so climbing was plumbing, not yet a climb. Overview 5.2 and 5.3: each tier is its own room with its own faces, and difficulty is the subtraction of flaws from the one brain. This increment gives every table its own cast of five. Overview asks for eight per tier with five drawn per sitting; five fixed per table is the smallest thing that makes each room a different room, and rotation is a later increment that adds members, not mechanism. Sections A to H above are shipped and untouched here: the brain never learned about tables.

### What matters

1. Walking into Back Room must feel like meeting new people who play differently, and the casts must get tighter and more aggressive up the rungs. The knobs prove the second deterministically; the blurbs and a walk prove the first. Room strength as EV is not measured: the brain has no equity oracle, and that is noted under "Not yet".
2. One mechanism: `castFor(tableId)` returns the table's five, in seat order 1..5. The brain is untouched; the knobs already exist.
3. Ids are persisted identity across every rung: `bot-<name>` with lowercase names, unique across the whole ladder, pinned by a test, never reused. Kitchen keeps its five exactly.

### The ladder, measured

The first cut of the casts followed a curve of "fewer flaws up the ladder", read as tighter and more aggressive. `scripts/ladder-study.ts` (a fixed hero against every room), `scripts/profile-grid.ts` (sixty hero profiles against a room) and `scripts/bankroll-study.ts` (a roll played from $500) measured what that produced, and it was wrong in three ways that a walk could not have shown:

- Kitchen paid a solid hero +4 BB/100 and Back Room +11: the first step up was a step down. Kitchen had one sink (Sam, -26) and three tight players plus Doyle (+20) competing for him; the hero faced a raise in 44% of hands there against 21% in Back Room.
- From $500 at Kitchen, 72% of solid-hero rolls busted below $60 inside 2000 hands. A +4 edge does not survive poker variance on a 500 BB roll; the loop failed at step one.
- Above Club nobody won and nobody lost. Nosebleeds played 10% VPIP with 6.5 BB pots and a 5% showdown rate: five nits, the best hero profile +2. In this brain the only reliable edge is preflop tightness (every hero with looseness 0.6 or more lost at Kitchen; postflop it exploits nobody), so a room of tight players is a room where nothing happens.

Two facts from the study set the new shape. A room's edge for solid play is its sink money divided by the solid players competing for it. And a maniac is close to break-even against tight players in this brain (Yuki -3 at Kitchen), so a loose-aggressive room is near zero-sum among itself, plays big pots, and pressures a tight hero through the blinds: hard and alive, where a tight room is hard and dead. So the ladder's axis is not tightness alone. It is: sinks thin out going up, position and aggression sharpen, stickiness falls and tilt fades. Looseness was left free in the first pass and the top came out looser than the middle; under the bluff cap it is not free any more, because looseness is what a tight hero beats, and the top rooms ended up the tightest on the ladder.

Targets, for the solid hero (`looseness 0.4, aggression 0.7, bluff 0.1, stickiness 0.2, position 1, tilt 0`) at 50000 hands seed 1 in `ladder-study`:

| Rung | hero BB/100 | mean pot (BB) | sinks (a member under -10) | The room |
|---|---|---|---|---|
| 1 Kitchen | +10 to +14 | 15+ | two | Soft: two who pay, one who raises, nobody sharp |
| 2 Back Room | +8 to +12 | 15+ | two | Still soft, one seat that reads position |
| 3 Grind | +5 to +8 | 13+ | one | Grinders, one gambler paying them |
| 4 Club | +2 to +5 | 12+ | one | Competent, one gambler still paying |
| 5 Society | 0 to +3 | 12+ | none under -10 | Nobody gives it away |
| 6 Vault | -3 to +1 | 11+ | none | Aggressive pressure begins, and nobody pays you off |
| 7 Whale | -5 to -1 | 11+ | none | Fast, relentless, and cheap to leave |
| 8 Nosebleeds | -8 to -3 | 11+ | none | The brain at its hardest |

The first pass at these targets hit every band by giving the top rooms bluff knobs of 0.5 to 0.72, and a second look with the station hero (Sam's knobs) showed why that is wrong: the brain's bluff is a raw frequency whatever the board, so a player who calls everything went from -29 BB/100 at Nosebleeds to -3.5. The elite room was beaten by calling. So two more constraints: bluff is capped at 0.35 for every member, with one designated bluffer per room allowed up to 0.5 (Yuki at Kitchen included), and the station hero must lose at least 10 BB/100 at every rung from High Society up. Pot size at the top comes from wide, aggressive value betting, and its floor there is 11 BB rather than 14. Targets are confirmed on two seeds at 50000 hands, because the top three rungs sit inside single-seed noise.

The second pass held that cap and measured what it costs. Bluff turned out to be nearly free for the solid hero and
expensive against the station: taking the top rooms from bluff 0.64 down to the cap moved the solid hero by under a big
blind a hundred and moved the station hero from -3.5 to worse than -25. What the cap costs is the top of the ladder. In
this brain the solid hero's profile is close to the optimum, so no room of five takes much off him: a room of near
copies of him holds him to about -1.4 BB/100 and plays a 5 BB pot, and no room measured with a pot of 11 BB or more
held him below 0. Rungs 6, 7 and 8 land at about +0.5, +2 and +2 against bands asking for -3 to +1, -5 to -1 and -8 to
-3: only the Vault reaches its band, and it reaches it from above.
The retune closes there. The design is the ordering of the rooms and what each one feels like, and both hold: the
six-seed line falls from the Kitchen to the Vault, the sinks sit where the targets put them, a station is punished
everywhere above the Club, and every pot clears its floor. The rung 7 and 8 bands stay in the table as a record of what
was aimed at and why this brain cannot reach it: a hero with no flaw cannot be beaten by a brain that never bets a draw.
Separating the top three is the draws increment's job, not another knob pass. Pot size at the top now comes from
looseness between 0.55 and 0.75 crossed with aggression from 0.85 to 0.98, and from stickiness: a room that calls plays
a bigger pot without paying the hero any more than a room that folds.

One more thing the second pass measured: a single 50000-hand seed carries a standard error near 5 BB/100 on the hero's
line, which is as wide as most of the bands. So the numbers below are read at six seeds, and the ladder's ordering is a
statement about that mean. It does not hold seed by seed, and a retune that chases one seed is chasing noise.

Also at every rung: preflop all-in under 1% for every seat, no member under -30 (a sink is a person, not a fountain), and every member's knobs inside `[0, 1]` with the cast's looseness spread at least 0.15 so a read exists. The mean pot column is what keeps the top rooms alive. The numbers are read at 50000 hands, where the same cast over five seeds spans about 6 BB/100 at the tight rooms and more at the loose ones, so a target is a band and a room that lands one point outside is retuned only if the ordering breaks.

The deterministic shape a retune must keep, across rungs 1..8 cast means: position non-decreasing, aggression non-decreasing, stickiness non-increasing, tilt non-increasing. Looseness is not constrained. The Chen mapping (`ceil(7.9 - 5.6 x looseness)`, steps at 0.339 / 0.518 / 0.696 / 0.875) still applies, and every cast spans at least two steps.

`pace` is free at every rung: it is character, not skill. The brain's ceiling is the brain: no draws, no multiway, no equity. Giving it a second dimension (draws, then equity) is the next brain increment; it raises every room's ceiling without changing this shape.

### What the rungs play like

`node --experimental-strip-types scripts/ladder-study.ts 50000 1` and the same with seed 2: the solid hero and the
station hero in seat 0 against each cast, every rung at Kitchen stakes and 150 big blinds, so a difference between two
rows is the players and not the blinds. Both seeds are recorded because neither one is the ladder: the shape is the
six-seed mean in the last column, and the two seeds show how far a single run wanders from it.

| Rung | solid s1 | solid s2 | station s1 | station s2 | mean pot (BB) | solid, six seeds |
|---|---|---|---|---|---|---|
| 1 Kitchen | 2.9 | 13.0 | -4.9 | 9.8 | 20.4 | 11.8 |
| 2 Back Room | 10.0 | 11.9 | -30.3 | -27.6 | 16.5 | 11.0 |
| 3 Grind | 3.2 | 12.0 | -30.8 | -29.6 | 13.7 | 6.6 |
| 4 Club | 0.2 | 9.9 | -39.0 | -25.3 | 12.2 | 4.8 |
| 5 Society | 2.9 | 4.3 | -31.2 | -26.4 | 13.7 | 3.3 |
| 6 Vault | 3.6 | 2.8 | -40.7 | -35.5 | 11.4 | 0.5 |
| 7 Whale | -4.1 | 5.6 | -33.4 | -33.7 | 11.1 | 2.1 |
| 8 Nosebleeds | 0.6 | -0.1 | -41.0 | -33.7 | 11.2 | 1.8 |

The station hero is the criterion the bluff cap was written for, and it is met with room to spare: from High Society up
he loses between 26 and 41 BB/100 on both seeds, where the pre-cap casts let him off at -3.5. The mean pot clears its
floor at every rung. The solid hero's six-seed line falls down the ladder and lands in its band at rungs 1 to 6; the
Whale and the Nosebleeds sit three and five points above theirs, for the reason recorded above, and the Vault and the
Whale swap places by 1.6 BB/100, which is inside the noise even at six seeds.

The solid hero's six-seed VPIP is flat at 10.4% to 11.1%: he plays his own game everywhere, and what changes is what
the room does to it. The faced-raise column is the pressure: 47% at the Kitchen, where Yuki raises everything, then 24%
through the middle and 30% at the top.

Every seat of the seed 1 run, BB/100, in seat order:

| Rung | hero | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| 1 Kitchen | 2.9 | Mel 10.4 | Doyle 13.7 | Rita 6.9 | Sam -19.3 | Yuki -14.5 |
| 2 Back Room | 10.0 | Bruno -17.3 | Faye -18.6 | Otto -0.6 | Cleo 9.1 | Hank 17.4 |
| 3 Grind | 3.2 | Vance -19.9 | Tess -1.0 | Junie 5.7 | Pike 3.6 | Aldo 8.4 |
| 4 Club | 0.2 | Delia -10.9 | Rourke 0.8 | Kit -11.3 | Nils 12.4 | Beatrix 8.8 |
| 5 Society | 2.9 | Ingrid -8.9 | Casper 0.6 | Odile 3.7 | Marek 1.5 | Thane 0.1 |
| 6 Vault | 3.6 | Solveig -4.4 | Emil 1.5 | Petra -4.0 | Auguste -5.5 | Wren 8.9 |
| 7 Whale | -4.1 | Bram 2.6 | Nikita 4.8 | Hollis -5.1 | Zaid -1.5 | Lucia 3.5 |
| 8 Nosebleeds | 0.6 | Adair -2.3 | Roshan 2.4 | Yvette -3.6 | Colm -0.4 | Ines 3.3 |

The sinks are where the targets ask for them: two at the Kitchen and two at the Back Room, one at the Grind, one at the
Club (Kit is a second on this seed and not on the six-seed mean), none from High Society up. Nobody is under -30 on
either seed, and no seat goes all in preflop in as much as 0.05% of hands.

Rungs 6, 7 and 8 are close together because that is the brain's ceiling and the tuning found the edge of it. The hero
has no flaw to exploit and no room can out-play him by much, so what separates the top three is small and their
ordering lives in the six-seed mean rather than in any one run. The sign is the part to trust, and it is the ordering
that is the design, not the gap.

Cast means from `npm run bots:stats -- 2000 1 <tableId>`, the five regulars, the harness guest excluded. Read at
authoring time, not asserted; these move whenever a constant in sections A to H does.

| Rung | VPIP | PFR | showdown | tilted |
|---|---|---|---|---|
| 1 Kitchen | 30.0% | 15.8% | 9.3% | 9.8% |
| 2 Back Room | 25.8% | 11.5% | 9.9% | 7.0% |
| 3 Grind | 20.4% | 11.8% | 6.1% | 3.9% |
| 4 Club | 18.3% | 13.1% | 3.1% | 3.9% |
| 5 Society | 19.7% | 15.2% | 2.7% | 2.8% |
| 6 Vault | 17.7% | 14.7% | 2.1% | 2.0% |
| 7 Whale | 17.3% | 14.9% | 2.0% | 1.5% |
| 8 Nosebleeds | 17.2% | 15.3% | 1.8% | 0.9% |

Under the bluff cap the top rooms are tight and aggressive rather than wide: VPIP falls from 30.0% to 17.2% and PFR
holds near 15% while the showdown rate collapses from 9.3% to 1.8%. That is the whole difference between the bottom of
the ladder and the top in this brain. What keeps the top rooms from being the dead nit rooms of the first cut is
stickiness: the ladder's stickiness still falls all the way up, from 0.64 to 0.45, but it never goes near zero, and
that is what holds the pot at 11 BB with a 17% range.


### The casts

`src/bots/cast.ts` holds `CASTS`, one entry per `LADDER` id; `CAST` is the Kitchen entry under its old name so everything written before the ladder still reads. `castFor(tableId)` checks `Object.hasOwn` and throws its own error, so `constructor` is an unknown table and not a function. Knobs were authored first and the stats above read against them; names and blurbs were written last, against the settled numbers. A blurb names the flaw (low rungs) or the style (high rungs) the knobs make true, in the voice of a regular describing them to a newcomer, and never names a knob.

Columns are looseness, aggression, bluff, stickiness, pace, position, tilt.

#### 1 Kitchen: the regulars

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Mel | Folds all night and shows you aces when she finally plays. | 0.1 | 0.3 | 0 | 0.25 | 0.35 | 0.8 | 0.6 |
| Doyle | Raises when he plays and plays only what he can raise. | 0.4 | 0.7 | 0.1 | 0.62 | 0.45 | 0.1 | 0.3 |
| Rita | Solid, patient, hard to read. | 0.55 | 0.5 | 0.08 | 0.62 | 0.6 | 0.45 | 0.1 |
| Sam | Will call you down with anything that touched the board. | 0.7 | 0.15 | 0.03 | 0.84 | 0.15 | 0.05 | 0.4 |
| Yuki | Bets, bets again, and sometimes has it. | 0.96 | 0.68 | 0.5 | 0.89 | 0.2 | 0 | 1 |

#### 2 Back Room: still flawed, a little less obviously

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Bruno | Bruno has never seen a hand he did not like, and losing one only makes it worse. | 0.72 | 0.5 | 0.2 | 0.58 | 0.25 | 0.3 | 0.6 |
| Faye | Faye calls. What it costs her does not really come into it. | 0.64 | 0.2 | 0.02 | 0.78 | 0.15 | 0.2 | 0.5 |
| Otto | Otto is a perfectly sensible player right up until a pot goes wrong. | 0.55 | 0.55 | 0.1 | 0.6 | 0.5 | 0.5 | 0.35 |
| Cleo | Cleo actually notices where she is sitting, which puts her ahead of most of this table. | 0.42 | 0.65 | 0.12 | 0.62 | 0.6 | 0.45 | 0.2 |
| Hank | Hank folds for an hour, loses one pot, and spends the next one playing like Bruno. | 0.34 | 0.7 | 0.06 | 0.54 | 0.4 | 0.35 | 0.7 |

#### 3 The Grind: fewer calling stations

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Vance | Vance is the reason the rest of us still drive out here on a Tuesday. | 0.66 | 0.3 | 0.06 | 0.7 | 0.2 | 0.25 | 0.55 |
| Tess | Tess bets whether or not the flop helped her, and good luck telling which. | 0.58 | 0.78 | 0.25 | 0.6 | 0.35 | 0.62 | 0.4 |
| Junie | Junie grinds. No hands you will remember, and no mistakes either. | 0.48 | 0.64 | 0.12 | 0.6 | 0.55 | 0.58 | 0.25 |
| Pike | Pike opens from the good seats and folds from the bad ones, and takes his time over both. | 0.41 | 0.66 | 0.12 | 0.58 | 0.65 | 0.72 | 0.2 |
| Aldo | Aldo plays nothing for an hour and then everything for twenty minutes. | 0.35 | 0.62 | 0.08 | 0.58 | 0.45 | 0.48 | 0.5 |

#### 4 Club Level: competent, one gambler

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Delia | Delia is the gamble in this game, and she is quick about it. | 0.72 | 0.78 | 0.25 | 0.58 | 0.2 | 0.4 | 0.45 |
| Rourke | Rourke pays off more than he should and still wins the pots that matter. | 0.52 | 0.74 | 0.12 | 0.6 | 0.5 | 0.76 | 0.3 |
| Kit | Kit is quiet, reads the seat before the cards, and is rarely in the wrong pot. | 0.42 | 0.78 | 0.15 | 0.58 | 0.6 | 0.88 | 0.15 |
| Nils | Nils folds most of it and raises the rest, and there is very little in between. | 0.36 | 0.84 | 0.18 | 0.56 | 0.3 | 0.86 | 0.3 |
| Beatrix | Beatrix will not pay you off, and she is never out of position for long. | 0.3 | 0.74 | 0.1 | 0.54 | 0.7 | 1 | 0.1 |

#### 5 High Society: polished, one who tilts

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Ingrid | Ingrid plays the widest range in the room and takes a beat personally. | 0.63 | 0.72 | 0.3 | 0.54 | 0.3 | 0.55 | 0.4 |
| Casper | Casper leans on you from the good seats and is nowhere to be found from the bad ones. | 0.59 | 0.82 | 0.32 | 0.52 | 0.45 | 0.85 | 0.2 |
| Odile | Odile raises. If you want a cheap flop, wait for the hands she throws away. | 0.55 | 0.9 | 0.42 | 0.5 | 0.15 | 0.8 | 0.1 |
| Marek | Marek is the patient one, and he will follow you one street further than you wanted. | 0.51 | 0.7 | 0.22 | 0.48 | 0.65 | 0.75 | 0.25 |
| Thane | Thane plays the seat as hard as the cards and lets go the moment the price turns. | 0.47 | 0.8 | 0.26 | 0.46 | 0.55 | 1 | 0.05 |

#### 6 The Vault: where the pressure begins

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Solveig | Solveig sees more flops than anyone here and still leaves ahead most nights. | 0.58 | 0.86 | 0.32 | 0.52 | 0.5 | 0.75 | 0.3 |
| Emil | Emil is fast, wide and relentless, and the pressure is the entire idea. | 0.54 | 0.93 | 0.5 | 0.5 | 0.2 | 0.9 | 0.1 |
| Petra | Petra bets every street she is allowed to and makes you prove it each time. | 0.51 | 0.95 | 0.35 | 0.48 | 0.35 | 0.85 | 0.2 |
| Auguste | Auguste never rattles and never hurries, and you will not bluff him off a hand he likes. | 0.48 | 0.88 | 0.32 | 0.46 | 0.7 | 0.85 | 0 |
| Wren | Wren folds all the way round to the button and then owns the pot. | 0.42 | 0.9 | 0.34 | 0.44 | 0.6 | 1 | 0.1 |

#### 7 Whale Waters: fast, relentless, and they let go cheap

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Bram | Bram is a rich man enjoying himself, and everyone here is very polite to him. | 0.6 | 0.88 | 0.34 | 0.5 | 0.15 | 0.8 | 0.25 |
| Nikita | Nikita picks her seat, picks her spot, and there is no talking her out of either. | 0.55 | 0.96 | 0.5 | 0.48 | 0.4 | 0.95 | 0.05 |
| Hollis | Hollis plays a narrow game very hard and drops it the second it stops being cheap. | 0.51 | 0.93 | 0.35 | 0.46 | 0.55 | 0.9 | 0.15 |
| Zaid | Zaid raises or he folds, from the seat he wants, and nothing at the table changes that. | 0.48 | 0.98 | 0.35 | 0.44 | 0.25 | 1 | 0 |
| Lucia | Lucia waits out the whole table and then takes exactly one pot off you. | 0.44 | 0.92 | 0.32 | 0.42 | 0.65 | 0.95 | 0.1 |

#### 8 Nosebleeds: the fewest flaws this brain allows

| Name | Blurb | L | A | B | S | Pa | Po | T |
|---|---|---|---|---|---|---|---|---|
| Adair | Adair plays the widest game up here and is quick enough to get away with it. | 0.61 | 0.9 | 0.35 | 0.49 | 0.25 | 0.9 | 0.15 |
| Roshan | Roshan raises nearly everything he plays and has done it before you finish sitting down. | 0.55 | 0.98 | 0.5 | 0.47 | 0.1 | 1 | 0.05 |
| Yvette | Yvette is the even one, which in this room is the hardest way to play. | 0.52 | 0.95 | 0.35 | 0.45 | 0.5 | 0.95 | 0.1 |
| Colm | Colm folds anything the price argues against and puts the rest straight in your face. | 0.48 | 0.97 | 0.35 | 0.43 | 0.35 | 1 | 0 |
| Ines | Ines turns up in a hand maybe twice an hour, and it costs you both times. | 0.45 | 0.94 | 0.32 | 0.41 | 0.7 | 0.95 | 0.1 |

### Wiring

- A resumed sitting's bots are whoever its records say sat: `currentSession` takes the seat ids from the first saved record when there is one, and from `botsAt(table)` only for a sitting with no hand yet. `resume` still refuses records that disagree with each other. This is what makes the change safe for any sitting already open at a non-Kitchen table with Kitchen's faces, and it is the truthful source anyway. `currentSession(store, account, botsAt)` is the one signature change; the play tests pass a `() => ids` adapter. `sitDown` stays array-shaped, and `sit` seats `castFor(table.id)`.
- `app/table/Table.tsx`: `const members = session.seats.slice(1).map((s) => memberOf(s.playerId))` once, used for profiles, moods, names and blurbs alike. The screen resolves the sitting's own stored seat ids rather than the current table's cast, for the same reason `currentSession` does: a resumed sitting seats whoever its records say sat, and the screen must show those faces. `memberOf(id)` is a lookup across every cast (ids are unique ladder-wide) and throws its own error on an unknown id.
- `scripts/bot-stats.ts`: usage `npm run bots:stats -- [hands] [seed] [tableId]`, default `kitchen`. The harness plays every rung at Kitchen stakes and 150 BB, which is exactly why a difference there is the players and not the blinds. Its numbers are read, not asserted.

### Tests

`test/casts.test.ts`, one file, deterministic throughout. It does not restate the knob table: a band per knob per rung was the same numbers written twice, and it went out with the retune. What is asserted is identity, the shape across rungs, and one behavioural case. The Chen step is the arithmetic the looseness boundaries came from (`ceil(7.9 - 5.6 * looseness)`, checked against the boundaries section C lists).

- Ids: the forty pinned literally as one list in room order, so a rename or a reshuffle fails; each `bot-` plus the lowercase name; `CAST` is the Kitchen array; every `LADDER` id has a cast of five; no member in two casts; `castFor` and `memberOf` both throw on an unknown id and on `constructor`.
- Names: one word each, unique across all forty, no two in a room sharing a first letter.
- Every knob of every member inside `[0, 1]`.
- A read exists in every room: a looseness spread of at least 0.15 and at least two preflop opening steps.
- The shape, across rungs 1..8 cast means: aggression and position non-decreasing, stickiness and tilt non-increasing, equality allowed. Looseness is not constrained and no longer falls.
- Seating, in `test/play.test.ts`: `join` seats `castFor(table.id)` in order for every table; a sitting with a hand behind it resumes with the ids its records name even when the table's cast says otherwise; and a sitting whose second record seats a different five is refused by `currentSession` (`seat identity changed`), never folded into a stack.
- The bluff cap: nobody above 0.5, and at most one member of a room above 0.35. This is the constraint the station criterion turns on, so it is asserted rather than left to the tables.
- The behavioural cases, two of `ladder-study`'s heroes in seat 0 against three rooms for 30000 seeded hands through `test/bots/simulate.ts`, lazily on the first test that asks: the Nosebleeds' mean pot is at least 10 big blinds (measured 11.2), the station hero loses at least 20 BB/100 at the Nosebleeds (measured -44.1 here, -34 to -41 at 50000 hands on two seeds), and no seat in any of the three goes all in preflop in as much as 1% of hands. Each margin is several standard errors inside what is measured. The solid hero's Kitchen-over-Nosebleeds margin was asserted through the retune and is not any more: it is 10 BB/100 on the six-seed mean and a single 30000-hand seed cannot see it, so it is read from the tables above and protected by the deterministic shape.
- The Kitchen contract test (`test/bots-stats.test.ts`) is unchanged and still green through both retunes. Kitchen's knobs moved again in the second one (Doyle, Sam and Yuki all got stickier) and every band still holds; no band was re-derived.
- The walk: Back Room's faces and blurbs on the screen, one hand that reads like a blurb, then the lobby again.

### Decisions

- Five fixed per table rather than eight with rotation: rotation is content plus a draw; the room being different is the thing to test first.
- The records name a sitting's bots, the cast names a fresh sitting's: one truth for a persisted fact, and no migration.
- Deterministic knob assertions rather than a stochastic climb assertion: a single-seed strict inequality on eight means is a coin flip dressed as protection; the knobs are what the design controls. The behavioural cases pin only what sits several standard errors outside a seed's noise (the station criterion, the top room's pot, no stack-offs), and the tables above are the read that catches an authoring mistake no assertion would.
- The play layer takes a function for the bot ids rather than importing the cast: it stays a layer below the bots, and the app is where tables meet casts.


## Not yet

Cast rotation (eight per room, five drawn); draws and equity in the brain, the next increment, measured with the same three scripts; a visible tilt cue; server-side verification would need the bots' inputs, mood included. Draws and multiway adjustment, art, equity calculation, opponent modelling, per-bot history.

## Decisions

- Chen for preflop: published, tiny, good enough for "does this hand belong in a range". The tie-break is the smallest thing that removes its ties without changing its ordering.
- Price and commit instead of a raise count: the view has no raise count, and commitment is the thing the stack-offs violated.
- The bar is bounded rather than the price weight being kept small. A small weight made stickiness decoration; the bound is what lets both be real.
- The stack cap is one rule on every street rather than a preflop special case, and it gates crossing rather than staying, because a bot that folds after committing half its stack is worse than one that never committed it.
- Constants are tuned to spots and orderings, never the reverse: the spots are what a poker player would recognise as right, and they do not move.
