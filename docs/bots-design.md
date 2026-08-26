# Bots design: one brain, five regulars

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

`src/bots/cast.ts`: the five regulars with a name, a one-line blurb, and a profile that agrees with it. The app imports it directly.

Bot ids are persisted identity: they sit in every saved hand record and `resume` refuses a record whose seat ids differ. They stay exactly `bot-mel`, `bot-doyle`, `bot-rita`, `bot-sam`, `bot-yuki`, and a test pins the list. Changing one is a migration, not an edit.

| Name | Blurb | looseness | aggression | bluff | stickiness | pace |
|---|---|---|---|---|---|---|
| Mel | Folds all night and shows you aces when she finally plays. | 0.1 | 0.3 | 0.0 | 0.2 | 0.35 |
| Doyle | Raises when he plays and plays only what he can raise. | 0.4 | 0.8 | 0.1 | 0.4 | 0.45 |
| Rita | Solid, patient, hard to read. | 0.55 | 0.5 | 0.08 | 0.5 | 0.6 |
| Sam | Will call you down with anything that touched the board. | 0.7 | 0.15 | 0.03 | 0.75 | 0.15 |
| Yuki | Bets, bets again, and sometimes has it. | 0.95 | 0.85 | 0.25 | 0.4 | 0.2 |

Sam's stickiness is 0.75 rather than 0.9 and Yuki's looseness 0.95 rather than 0.85 because a price weight of 0.2 pulls harder than a tenth of looseness: at 0.9 against Yuki's 0.4, Sam ends up the looser of the two facing a big bet, which is not what the blurbs say. The gap in looseness now covers the gap stickiness can open.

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

One Chen point at most, which is what makes it visible preflop. The shift is continuous but Chen is not, so what a seat is worth depends on where the bar already sits inside its point. The bar includes the price and the commitment of calling the blind, about 1.1 Chen points on top of `20 x base` (Mel 7.34, Doyle 5.66, Rita 4.82, Sam 3.46, Yuki 2.10), so Doyle really opens Chen 7 from a seat with no shift and Chen 8 under a shift of more than 0.24 of a point. In practice the full shift moves Mel, Doyle and Rita one point tighter from every seat outside the blinds, where the cheaper price gives the point back, and leaves Sam and Yuki where they are, which is the point of the knob: at the bottom of the ladder ignoring position is a flaw, and it belongs to the ones whose blurbs say so.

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
| Doyle | 0.7 | 0.3 |
| Rita | 0.9 | 0.1 |
| Sam | 0.1 | 0.4 |
| Yuki | 0.3 | 1.0 |

Position is a new dimension of play, and it costs the tight end of the cast range they never had to spare: with no shift Mel plays about 5.8% of hands against what was a 5% band floor, and Doyle at a full point sat on his 12% floor. Turning the knob down until the old floors held (Mel 0.2, Doyle 0.35) made the rock read the seat less than the maniac, which is the knob lying. So the floors moved with the increment, deliberately and here: Mel 3%, Doyle 10%. The bands still forbid drift; they were re-derived once, for a cause the doc names.

Rita is the one who does not tilt; Yuki does nothing else; Mel tilting is the one surprise the table can offer, and rare, because she rarely loses a big pot.

### Tests

Both knobs are required, so every `Profile` literal (the cast, the harness guest, the spots) names them, `PROFILE_KNOBS` lists them, and the knob test pins the list's contents from the export rather than a copy. The spot helper `everyone()` zeroes `position`, so those spots are pinned to the oracle they were; spots that iterate `CAST` directly take the live shift and move when a cast value moves. A legacy spot that flips anyway is a constant to re-derive, never a spot to relax.

- Position: `behind` on hand-authored seats, six handed: first to act preflop has five behind, the big blind zero, the button zero postflop, folded and all-in seats not counted, and nothing counted once a raise is faced. Doyle with K-Jo (Chen 7, the top of his opening range) folds first to act where the same profile with `position` 0 plays it: that contrast is the assertion. That he still opens it folded around in the small blind is a plain sanity check and not a second contrast, because a bot with no shift opens there too.
- Tilt: `afterHand` with a loss under 25 BB leaves a cold mood cold and counts a hot one down; at 25 BB sets `round(6 * tilt)`, 0 for `tilt` 0; a second big loss restarts rather than adds; a winner is never tilted. `inMood` at 0 returns the same object; hot at `tilt` 1 is looseness and aggression +0.25 clamped, pace down 0.125, and the output passes `validateProfile` over a grid including pace 0 and looseness 1. Behaviourally: a hot Mel calls K-Jo in the small blind of a limped pot where the cold Mel folds it, with `position` zeroed on both, because Mel's seat shift is worth more than her tilt and the seat is not what that spot is about.
- The random legality loop runs with a `position` 1 profile and a hot cast member among its profiles, so the shifted bar and the mood branch carry the same structural assertions as everything else.
- The harness carries moods, so the cast table describes the bots as they play, and prints a `tilted` column (fraction of hands played hot), read and not asserted. The bands in `test/bots-stats.test.ts` must not break: they do not prove position or tilt works, the spots do, but if either breaks a band or the ordering, `POSITION_WEIGHT`, the tilt constants or the cast values move first; a band moves only with a written reason, as the position floors did. Stats are read after position lands and again after tilt.

## Not yet

A visible tilt cue; server-side verification would need the bots' inputs, mood included. Draws and multiway adjustment, the other seven tiers, art, equity calculation, opponent modelling, per-bot history.

## Decisions

- Chen for preflop: published, tiny, good enough for "does this hand belong in a range". The tie-break is the smallest thing that removes its ties without changing its ordering.
- Price and commit instead of a raise count: the view has no raise count, and commitment is the thing the stack-offs violated.
- The bar is bounded rather than the price weight being kept small. A small weight made stickiness decoration; the bound is what lets both be real.
- The stack cap is one rule on every street rather than a preflop special case, and it gates crossing rather than staying, because a bot that folds after committing half its stack is worse than one that never committed it.
- Constants are tuned to spots and orderings, never the reverse: the spots are what a poker player would recognise as right, and they do not move.
