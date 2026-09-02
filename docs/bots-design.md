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

### A. Made hands, 0..1, from the hole cards

`made(view)` grades what the hole cards have made, and only the part of it the hole cards made. It was the whole of `strength` until section I; `strength` is still this on every street where nothing is left to come.

- A five-card board that already beats or matches the hand (`evaluate(board) >= evaluate(hole + board)`) is worth 0.15: the hole cards add nothing. 2-3 on 9-8-7-6-5 folds to a bet.
- A pair or two pair the board holds by itself is worth 0.15 as well. 7-2 on 8-8-3 is nothing, A-K on 8-8-3-3 is nothing, 8-2 on 8-8-3 is trips and A-K on K-8-5 is top pair; a set on a paired board still plays.
- Trips, a full house or quads the board holds by itself are worth the kicker the hole cards play, `0.5 + 0.4 * (kicker - 2) / 12`: an ace beside board quads is 0.9 and a deuce is the floor at 0.5. A house uses all five board cards, so no kicker plays and the hand is nothing.
- Two pair where the hole made only one of them is graded as that pair alone, with the other hole card as its kicker: A-8 on 8-3-3 is top pair, top kicker, not two pair.
- A pair is graded against the board's ranks with their duplicates kept, so a pair of fives on 8-8-5 is bottom pair rather than the board's second card, and a pocket pair on a paired board still lands in its own category.
- A pocket pair has no kicker of its own: the board never lends it one, and over the board it grades in its own band above top pair, `0.70 + (rank - 2) / 12 * 0.05`. A-A beats K-K beats Q-Q on the same board, aces reach 0.75 and are exempt from the stack cap, and every overpair beats top pair with any kicker.
- Otherwise: high card 0.15; one pair 0.4 below the board's top card, 0.5 on the board's second card, 0.65 on top pair, each plus a kicker tie-break up to 0.05; two pair 0.75; trips 0.82; straight 0.88; flush 0.92; full house 0.97; quads 0.98; straight flush 0.99. Draws are graded on this same scale in section I. No multiway discount yet.

### B. Preflop resolution

Preflop strength is Bill Chen's published score over 20, floored at 0, plus a tie-break of `((lo - 2) / 12 * 0.9 + (suited ? 0.1 : 0)) / 100` Chen points, where `lo` is the lower card's rank. The tie-break is always under one point, so it orders hands inside a Chen step without ever reordering the steps themselves: K-Qo beats T-9s, both of which are eight points, and neither reaches J-Ts at nine. The `chen()` export stays the published integer and its test stays exact.

### C. Price, commitment, and the bar

Read from the view: `me = view.seats[view.seat]`, `toCall = legal.call ? legal.call.to - me.streetCommitted : 0`.

- `price = toCall / (view.pot + toCall)`. `view.pot` already includes the bet being faced, so a pot-sized bet is a price of one third.
- `atRisk = max(0, effectiveStack - me.handCommitted)`, what is left of the effective stack (section J), and `commit = atRisk > 0 ? min(toCall, atRisk) / atRisk : 0`: the share of that money the call costs, so it sits in [0, 1]. One when the call costs everything still in play, zero when nothing more of it is at risk. A share rather than a bare ratio because a seat can have as much in as the effective stack, and then the call only buys back its own uncalled chips: the old floored denominator read that free call as `commit` 50 and folded every hand to it. At equal starting stacks `atRisk` is `me.stack` and this is the same number.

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

On every street, and on the bot's own bets and raises as well as its calls: a bot may not cross 40% of the effective stack (section J). Exempt above 0.65 preflop (Q-Q and better) and 0.75 postflop (two pair and better). The depth gate and the cap both measure that one number, and it is recomputed at every decision from the opponents still in the hand: when the largest opponent folds the bound shrinks, so the cap can move down or turn off in the middle of a hand. A bot whose effective stack is under 20 big blinds is not capped at all. At equal starting stacks the effective stack is `stack + handCommitted` and this is unchanged.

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

## Draws

The ladder retune found the brain's ceiling and named its cause: the only edge in it was preflop tightness and the only liveliness was a bluff that ignored the board, so no room could be hard for a calling station and hard for a tight player at once, and the top three rungs did not separate. The same fact is what a person finds in twenty hands: a bot's bet means a made hand. This section is the one thing that fixes the cause.

### I. Draws

`strength(view)` is `made(view)` preflop and on the river, and `max(made, 0.15 + equity)` on the flop and the turn, where `equity` is the chance the hand reaches a straight or a flush by the river. A draw is worth its equity on the same 0..1 scale as a made hand, so the existing bar prices it and the existing aggression branch bets it. The semi-bluff comes for free and nothing else in the brain changed.

`outs(hole, board)` is a count over thirteen ranks and four suits. It calls neither `made` nor `strength`.

- An out is an unseen card (the 52 less the hole cards and the board; other players' cards are unknown, so they are unseen the way a person counts them) whose arrival makes a straight, a flush or a straight flush that the hole cards are part of. That is the whole definition, and the oracle test states it through the evaluator: `category(evaluate(hole + board + c))` is straight, flush or straight flush, and either the board plus `c` is under five cards (a four-card board cannot make either alone, so a hole card is in it) or `evaluate(hole + board + c) > evaluate(board + c)`. Improving to a pair, two pair, a set, a full house or quads is not a draw: sets do not draw to boats here, and overcards are not outs.
- What runs: a flush out is a card of a suit that hole plus board hold exactly four of, at least one of them in the hole. A straight out is a rank that gives the hand a higher straight than the board makes with the same card, which is what keeps a board's own draw off the count: on 4-5-6-7 an eight is an out only for a hand holding a nine, because for anyone else it makes the board's own straight and the hand can only tie it. In the suit of a four-card board flush a straight out is dead for the same reason, the arriving card making the board's flush. A card that is both a straight out and a flush out is one out. At most fifteen outs exist under this definition (eight straight outs, nine flush outs, two shared), which is why the bound below holds.
- Equity: two cards to come on the flop, `1 - (1 - outs / 47) * (1 - outs / 46)`; one on the turn, `outs / 46`.
- Counting is skipped when `made >= 0.88`, and the gate is load-bearing: `outs` is only defined for a hand under a straight, because on a hand that already holds one every unheld rank reads as a straight out (33 on a made wheel with a flush draw). Under the gate the fifteen-out bound holds and the most a draw can grade is `0.15 + equity(15) = 0.69`.

Where that puts the common draws, flop then turn: flush draw (9 outs) 0.50 then 0.35; open-ender (8) 0.46 then 0.32; gutshot (4) 0.31 then 0.24; flush draw with an open-ender (15) 0.69 then 0.48. Against the made-hand scale: a flop flush draw sits at second pair, the combination draw sits above top pair with a small kicker and just under it with an ace, a turn flush draw sits below bottom pair, a gutshot is a little better than nothing. Those are the orderings a poker player would give.

What follows from the existing rules, with no new code:

- Checked to, a flop flush draw (0.50) is above every Kitchen regular's raise bar except Mel's (a tight, position-aware regular higher up, Beatrix first to act, also sits just over it), so it is bet at the profile's `aggression`: a bot at 0.7 fires it on most seeds and one at 0.15 on few. That is the semi-bluff. The `bluff` knob is untouched and still fires only on hands under the raise bar, and it is why a bot's bet has stopped meaning a made hand. Two consequences are accepted rather than gated: the aggression branch has no opponent-count guard, so the loosest regulars will now open a gutshot into five players where the bluff branch would not; and under twenty big blinds, where the cap is off, a draw's bet can be promoted to the shove like any value bet. Both are what a loose short stack does, and both belong to the multiway increment if the studies say otherwise.
- Facing a bet, a draw answers to the price like any other hand. A flop flush draw at 0.50 clears Rita's bar against a half-pot bet, so she calls or raises the hand she used to fold. A gutshot (0.31) against a pot-sized flop bet is folded by Mel and called by Sam, and a turn flush draw (0.35) splits the cast the same way.
- The stack cap is untouched. Every draw grades under its postflop exemption (0.75) by the fifteen-out bound, so a deep bot never stacks off on a draw: a call that would cross 40% of the starting stack is refused unless it is priced six to one, where the same call at fifteen big blinds is made. A hand that is both made and drawing keeps the higher of the two grades and nothing else.

### Tests

- `outs` on hand-authored spots, each on a flop and the corresponding turn: flush draw 9, open-ender 8, gutshot 4, double belly buster 8, flush draw plus open-ender 15; two of a suit in the hole with one on the board 0; an open-ender on a four-suited turn board the hand has no card of 6, the two dead outs being the board's flush; a board straight draw the hole cards never play 0, including the pair-the-board case (7-2 on 4-5-6-7, where the threes and the eights both make the board's own straight); ace-x on a paired board 0, so no phantom outs when the board trips; a set and two pair 0, because boat outs are not draws.
- The oracle, in the same file: over 5000 seeded random spots dealt from a shuffled deck, flops and turns alike, `outs` equals the enumeration through the evaluator defined above, `outs <= 15` on every spot under the gate, and whenever `made < 0.75` the returned `strength` is under the literal 0.75, which makes the cap bound structural rather than arithmetic.
- Decision spots: Rita no longer folds a half-pot flop bet with a bare flush draw (she calls or raises it) and still folds the same ace high without the fourth heart, which is the whole contrast; with `bluff` zeroed, a bot checked to on the flop bets a flush draw on most of 200 seeds at aggression 0.7 and on few at 0.15, and with `aggression` zeroed calls the same draw against a half-pot bet; Mel folds a gutshot and a turn flush draw to a pot-sized bet where Sam calls both; the cap refuses a flush-draw call that would cross 40% of a 150 big blind stack at worse than six to one and allows the same money at fifteen big blinds; a busted draw on the river is nothing and folds to a bet for everyone.
- One aggregate band in `test/bots-stats.test.ts`: the Kitchen table's mean pot, 22.1 BB before draws and 25.0 after, banded at 23.5 to 30. The showdown rate was the first choice and was dropped: it read 25.9% before and 28.6% after, but it is not monotonic in the draw grade (a floor of 0.30 gave 34.6% and a floor of 0.60 gave 36.5%), so a band on it that the old brain failed was not available. The pot is monotonic (33 BB at a 0.30 floor), so the band excludes the pre-draws brain on one side and a runaway grade on the other. The preflop bands there are untouched and still hold; preflop is not a street draws changed.
- The existing "nobody bluffs into four other players" spot moved: its board was `9d 8s 5c`, which gives seat 1's 7-2 a gutshot and puts it over Yuki's raise bar. The spot is about the bluff branch, so the board changed to `Kd 8s 3c` and the assertion did not.
- The `Math.random` grep and the random legality loop cover the new code as they cover the rest.

### Decisions

- `max`, not a sum. A small pair with a flush draw is graded as the flush draw, 0.50 over 0.45, and top pair with one is still top pair. Adding them would be a second scale to tune, and the studies can say whether it is needed.
- The count runs and the enumeration proves it. A seven-card `evaluate` costs about 12.5 us, so enumerating 47 unseen cards would add about 0.6 ms to nearly every postflop decision; the counter touches thirteen ranks and four suits instead. The ladder cast test, the longest thing in the suite, went from 42.2 s to 46.0 s, and that rise is the extra streets draws buy rather than the count itself.
- A straight out is defined against what the board makes with the same card, not against a hole card appearing in the run. The looser reading counts the eights on a 4-5-6-7 board for a hand that cannot beat the board's own straight with them, and it counts a straight out in the suit of a four-card board flush; the evaluator calls both a tie, and the oracle caught both before they shipped.

## The effective stack

Every tuning pass to here read the bots at exactly equal stacks, and that is not the game. `advance`
in `src/table.ts` carries a stack from hand to hand and refills a bot only when it busts, so stacks
drift after every pot. Measured with them drifting, the brain was not playing poker: it was playing
depth. The solid hero at the Kitchen read +16.7 BB/100 on reset stacks and -23.6 with stacks
carrying, 70% of $500 rolls busting inside 2000 hands. Holding both sides flat says why.

| hero vs bots (BB) | before | with the effective stack |
|---|---|---|
| 40 vs 150 | -31.5 | -13.2 |
| 80 vs 150 | -18.2 | not re-read |
| 150 vs 150 | +16.7 | +16.7 (the same 100 seeds, identical) |
| 250 vs 150 | +53.4 | not re-read |
| 400 vs 150 | +101.3 | +11.3 |
| 150 vs 400 | -48.1 | -16.5 |
| stacks carry (the game) | -23.6, 70% busted | +4.3, 11% busted, median roll $559.50 from $500 |

The cause was that both of the brain's stack-relative measures read the seat's own stack alone:
`commit = toCall / me.stack` in section C, and the stack cap's 40% of `me.stack + me.handCommitted`
in section D. Sizes are pot-relative, so they carry across depths, and a 400 big blind seat would put
160 big blinds in with a medium hand while a 150 big blind opponent had to fold the same hand to a
bet costing a third of its stack. In the game a player who loses a pot is shorter and then loses
faster.

### J. The effective stack

`effectiveStack(view, me)` is this seat's starting stack, `me.stack + me.handCommitted`, bounded by
the largest `stack + handCommitted` over the opponents whose status is not `folded`. It is not the
most the seat can win or lose: it ignores the dead money folded seats left behind and sums nothing
multiway, so three 150 big blind opponents read 150, the same as one. An all-in opponent is included and counts for its whole shove, because
a shove for 30 big blinds is 30 big blinds at risk and an all-in seat's `stack` is zero while its
`handCommitted` holds the shove. With no unfolded opponent it is the seat's own, which no live hand
reaches. One definition, no selector: both measures read it.

- `commit = min(toCall, atRisk) / atRisk`, zero when `atRisk = max(0, effectiveStack - me.handCommitted)` is zero: the share of what is still at risk that the call costs (section C).
- The stack cap and its depth gate measure `effectiveStack` in place of `me.stack + me.handCommitted`.

At equal starting stacks the effective stack is the seat's own, so both are algebraically today's
numbers and the change touches only the depth effect it is for. `bots:stats` no longer reproduces
that check: it carries stacks now, so its stacks are never equal for long. What holds it is
`test/bots-stats.test.ts` and `test/casts.test.ts`, which run the harness on reset stacks, where the
effective stack is the seat's own: every band there is unchanged.

Everything else is untouched: `price`, every size, the cap's two escapes, the bluff size (a share of
the seat's own remaining stack, because a bluff risks the bettor's chips), the shove promotion (a
share of the seat's own stack, because it is a real all in), `CAP_FREE_PRICE`, `DEEP_STACK_BB` and
`STACK_CAP`.

Three consequences worth stating. Against a lone opponent under 20 big blinds the depth gate turns the
cap off, which is right: the most at risk is that opponent's stack. The bound moves inside a hand as
opponents fold, so a seat capped on the flop can be uncapped on the turn once the big stack is out;
that is accepted, because the money to play for really did shrink. Against a 15 big blind and a 150
big blind opponent the bound is 150 and the cap holds at 60. And a deep seat now prices a short
opponent's shove the way the short seat does: facing 30 big blinds all in with 150 behind, `commit`
is 1, the bar sits at its 0.9 bound, and only aces call. That is the same answer this brain already
gives with 30 big blinds against 30, so it is not new, but the change has spread it to seats that
used to call. The commit weight is the first thing the retune under carrying reads should look at.

### Tests

- The legality loop takes its cap oracle from the fixture: the stacks it dealt, the acting seat's
  bounded by the biggest one still in the hand, never a restatement of `effectiveStack`. It asserts
  it has an opponent to bound by, and gains a stack set with one very short seat, so the effective
  bound is the binding one for the three deep seats.
- Depth invariance: top pair with an ace kicker (0.70, under the postflop exemption) with 500 in,
  facing a 150 big blind opponent's bet of 5600 into a pot of 6650, folds at 150 big blinds and at
  400 alike. Only the cap refuses it: at `commit` 0.386 and `price` 0.457 the bar is 0.580 for Yuki
  and 0.658 for Sam, both under the hand, and 6100 crosses 40% of the 15000 effective stack while it
  would not have crossed 40% of the 400 big blind seat's own 40000.
- The two `commit` spots. A seat that three-bets to 10000 of a 15000 effective stack and faces a
  shove is at `commit` 1 and folds kings, where without the `- me.handCommitted` it would read 0.333
  and every regular would call. And an authored refund spot, which the reducer cannot deal because it
  returns uncalled chips only at the end of a hand: a seat with 6000 in against a lone opponent all
  in for 5000 is at `commit` 0 and calls, where the old floored denominator folded top pair.
- The short shove: a 150 big blind seat facing a 30 big blind opponent's all-in answers it exactly as a
  30 big blind seat does, hand for hand (kings, queens, ace-king, aces), and calls with aces. The test pins
  the invariance, not the fold: what the short seat does with kings is the retune's question.
- The definition itself: a lone 15 big blind opponent bounds a 400 big blind seat at 1500, under the
  2000 the gate asks for; the same opponent all in still counts 1500; a 150 big blind opponent
  alongside it lifts the bound to 15000, capping the seat at 6000.
- `test/casts.test.ts` and `test/bots-stats.test.ts` still run on reset stacks, where their invariants
  mean something, and every band held unchanged. That is also what holds the equal-stack identity now
  that `bots:stats` carries.

### Decisions

- One definition for both measures. The alternative, a bound for the cap and the seat's own stack for
  `commit`, is two rules to tune and no clearer: both questions are "how much money is in play".
- All-in opponents are included. Excluding them would let a deep seat treat a shove it has to answer
  as if the money were not there.
- The harness learned to carry (`simulateTable(..., carry)`), and the assertion suites did not use it.
  A band read on carrying stacks moves with variance no seed controls; on reset stacks a moved band is
  attributable to the brain alone.

## The ladder's casts

The lobby made the ladder real and left every rung seating the same five regulars, so climbing was plumbing, not yet a climb. Overview 5.2 and 5.3: each tier is its own room with its own faces, and difficulty is the subtraction of flaws from the one brain. This increment gives every table its own cast of five. Overview asks for eight per tier with five drawn per sitting; five fixed per table is the smallest thing that makes each room a different room, and rotation is a later increment that adds members, not mechanism. Sections A to H above are shipped and untouched here: the brain never learned about tables.

### What matters

1. Walking into Back Room must feel like meeting new people who play differently, and the casts must get tighter and more aggressive up the rungs. The knobs prove the second deterministically; the blurbs and a walk prove the first. Room strength as EV is not measured: the brain has no equity oracle, and that is noted under "Not yet".
2. One mechanism: `castFor(tableId)` returns the table's five, in seat order 1..5. The brain is untouched; the knobs already exist.
3. Ids are persisted identity across every rung: `bot-<name>` with lowercase names, unique across the whole ladder, pinned by a test, never reused. Kitchen keeps its five exactly.

### The ladder, measured

Everything in this section was read with every stack reset to 150 big blinds before every hand, which
is what `simulateTable` did until the harness learned to carry. The game does not play that way: the
table layer keeps a stack from hand to hand and refills a bot only when it busts to zero. The two
disagree about the same player at the same table. The solid hero at the Kitchen is +16.7 BB/100 on
reset stacks and -23.6 BB/100 with stacks carrying, where 70% of $500 rolls bust inside 2000 hands.
Holding both sides flat says why: at 40 BB against 150 the hero is -31.5, at 150 against 150 he is
+16.7, at 400 against 150 he is +101.3, and at 150 against 400 he is -48.1. The brain measured
`commit` and the stack cap against its own stack alone, so whoever was deeper won out of all
proportion, and in the game stacks drift after every pot. Every tuning pass to here (the casts, the
retune, draws) was read at exactly equal stacks and could not see it.

So the tables below are superseded. They are kept as the record of what was aimed at and what the
equal-stack brain produced; they will be rewritten once, by the retune that follows the
effective-stack change, and not patched before then.

The carrying baseline, on the brain as it stands before that change. From $500 at the Kitchen,
`scripts/bankroll-study.ts` at 100 runs of up to 2000 hands: -23.6 BB/100 and 70% of rolls busted.
And `npm run bots:stats -- 2000 1`, which now carries, at the Kitchen:

| Bot | VPIP | PFR | preflop all-in | showdown | tilted |
|---|---|---|---|---|---|
| Mel | 4.8% | 1.9% | 0.0% | 3.9% | 1.6% |
| Doyle | 12.8% | 8.8% | 0.1% | 4.3% | 3.5% |
| Rita | 16.7% | 8.2% | 0.3% | 5.1% | 1.8% |
| Sam | 30.4% | 5.9% | 0.0% | 12.4% | 3.9% |
| Yuki | 60.6% | 41.4% | 0.0% | 14.9% | 21.4% |
| Guest | 13.5% | 7.3% | 0.1% | 5.0% | 5.1% |

Every seat plays tighter than the reset run prints, because a stack that has drifted down makes every
call a larger share of it and the commit term lifts the bar. That is the effect the next change is
about, seen from the other side.

And the same reads with the effective stack in (section J), which are where the retune starts.
`scripts/bankroll-study.ts` at 200 runs of up to 2000 hands, the same 200 seeds either way: -22.2
BB/100 and 67.0% of rolls busted before, +3.8 BB/100 and 10.5% busted after. `npm run bots:stats --
2000 1` at the Kitchen, carrying: Mel 6.3% VPIP, Doyle 14.5%, Rita 19.8%, Sam 32.6%, Yuki 58.9%,
Guest 15.7%, with preflop all-in at 0.1% for every seat.

One carrying `ladder-study` seed at 50000 hands says the ordering has to be re-measured, not
re-checked: the solid hero reads 79.6 / -8.7 / -3.9 / -11.5 / 59.7 / 38.0 / -1.5 / -4.8 up the rungs,
which is not an ordering, it is noise. A carrying run lets one seat ride a stack it won, so a single
seed swings many times wider than the 5 BB/100 the reset study carried, and the hero re-buys where a
bankroll would have left. What does survive one seed is the station hero, punished at every rung
(-25.7 to -35.3), and the pots, which are bigger everywhere. The retune reads six seeds, and the
tables below get rewritten from them.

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
The retune closed there. The design is the ordering of the rooms and what each one feels like, and both hold: the
six-seed line falls from the Kitchen to the Vault, the sinks sit where the targets put them, a station is punished
everywhere above the Club, and every pot clears its floor. The rung 7 and 8 bands stay in the table as a record of what
was aimed at.

Then draws landed (section I), and the question they were meant to answer has an answer: no, draws do not separate the
top three. Every room got livelier and every room got easier. The six-seed solid line went from 11.8 / 11.0 / 6.6 / 4.8
/ 3.3 / 0.5 / 2.1 / 1.8 to 14.6 / 13.3 / 6.9 / 5.4 / 6.5 / 0.7 / 3.6 / 2.9, and the mean pot rose at every rung, from
20.4 to 23.3 at the Kitchen and from 11.2 to 11.6 at the Nosebleeds. The whole line moved up rather than the top moving
down, and the Vault, the Whale and the Nosebleeds still sit inside 3 BB/100 of each other in an order the six-seed mean
does not defend. The reason is now clear and is not the one the retune guessed. Semi-bluffing costs a room money
against a hero who is himself semi-bluffing and priced correctly: draws gave the casts a second way to put chips in
with the worst of it, and the hero, whose bar prices a draw exactly as theirs does, collects. What draws bought is the
thing they were also for: a bot's bet no longer means a made hand, the showdown rate at the Kitchen table went from
25.9% to 28.6%, and High Society went from +3.3 to +6.5 because a room that calls a hero's draws down pays for them.
What no draw fixes is that the solid hero has no flaw for a room of five to exploit. Separating the top three needs the
brain to punish something the hero does, which means folding to strength or reading a range, and neither is a knob.
Pot size at the top comes from looseness between 0.55 and 0.75 crossed with aggression from 0.85 to 0.98, and from
stickiness: a room that calls plays a bigger pot without paying the hero any more than a room that folds.

One more thing the second pass measured: a single 50000-hand seed carries a standard error near 5 BB/100 on the hero's
line, which is as wide as most of the bands. So the numbers below are read at six seeds, and the ladder's ordering is a
statement about that mean. It does not hold seed by seed, and a retune that chases one seed is chasing noise.

Also at every rung: preflop all-in under 1% for every seat, no member under -30 (a sink is a person, not a fountain, and Bruno breaks it after draws, noted below), and every member's knobs inside `[0, 1]` with the cast's looseness spread at least 0.15 so a read exists. The mean pot column is what keeps the top rooms alive. The numbers are read at 50000 hands, where the same cast over six seeds spans about 6 BB/100 at the tight rooms and more at the loose ones, so a target is a band and a room that lands one point outside is retuned only if the ordering breaks.

The deterministic shape a retune must keep, across rungs 1..8 cast means: position non-decreasing, aggression non-decreasing, stickiness non-increasing, tilt non-increasing. Looseness is not constrained. The Chen mapping (`ceil(7.9 - 5.6 x looseness)`, steps at 0.339 / 0.518 / 0.696 / 0.875) still applies, and every cast spans at least two steps.

`pace` is free at every rung: it is character, not skill. The brain's ceiling is still the brain: draws are in it now (section I), multiway and equity against a range are not. Draws raised every room's pot and lowered nobody's ceiling; the next thing that could is the brain learning to fold to strength.

### What the rungs play like

`node --experimental-strip-types scripts/ladder-study.ts 50000 <seed>` for seeds 1 to 6, read after draws: the solid
hero and the station hero in seat 0 against each cast, every rung at Kitchen stakes and 150 big blinds, so a difference
between two rows is the players and not the blinds. Two single seeds are shown beside the means because neither one is
the ladder: the shape is the six-seed mean, and the two seeds show how far a single run wanders from it.

| Rung | solid s1 | solid s2 | station s1 | station s2 | mean pot (BB) | solid, six seeds | station, six seeds |
|---|---|---|---|---|---|---|---|
| 1 Kitchen | 12.0 | 15.4 | 7.6 | 4.7 | 23.3 | 14.6 | 2.6 |
| 2 Back Room | 6.2 | 16.4 | -26.1 | -23.1 | 18.7 | 13.3 | -24.9 |
| 3 Grind | -1.4 | 10.9 | -33.4 | -18.2 | 15.0 | 6.9 | -26.5 |
| 4 Club | -0.5 | 8.4 | -26.8 | -30.9 | 13.3 | 5.4 | -35.9 |
| 5 Society | 7.5 | 7.2 | -29.9 | -31.7 | 14.9 | 6.5 | -29.4 |
| 6 Vault | -1.6 | 2.7 | -30.2 | -29.7 | 12.1 | 0.7 | -30.9 |
| 7 Whale | 0.5 | 4.8 | -35.0 | -33.1 | 11.7 | 3.6 | -33.7 |
| 8 Nosebleeds | 1.9 | 5.5 | -32.8 | -22.2 | 11.6 | 2.9 | -32.2 |

The mean pot column is the six-seed mean and is tight: no rung's pot moves by more than 0.5 BB across the six runs. The
solid and station columns are not tight, which is the point of showing them; a single seed carries a standard error
near 5 BB/100.

The station hero is the criterion the bluff cap was written for, and draws left it met with room to spare: from High
Society up he loses 29 to 34 BB/100 on the six-seed mean, and no single seed above the Back Room lets him off better
than -18. The mean pot clears its floor at every rung and is a big blind or two larger everywhere than it was before
draws. The solid hero's six-seed line falls from the Kitchen to the Vault with one inversion, High Society at +6.5
sitting above Club Level at +5.4, and rungs 5, 7 and 8 now sit above their bands rather than in or near them. The bands
stay written as the record of what was aimed at; what this brain reaches is above them, for the reason set out above.

The solid hero's six-seed VPIP is flat at 10.3% to 11.5%: he plays his own game everywhere, and what changes is what
the room does to it. The faced-raise column is the pressure: 48% at the Kitchen, where Yuki raises everything, then 24%
through the middle and 30% at the top.

Every seat of the seed 1 run, BB/100, in seat order:

| Rung | hero | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| 1 Kitchen | 12.0 | Mel 7.9 | Doyle 18.6 | Rita -0.3 | Sam -11.9 | Yuki -26.4 |
| 2 Back Room | 6.2 | Bruno -31.6 | Faye -19.1 | Otto 18.6 | Cleo 6.8 | Hank 19.1 |
| 3 Grind | -1.4 | Vance -20.4 | Tess -3.6 | Junie 0.2 | Pike 9.5 | Aldo 15.6 |
| 4 Club | -0.5 | Delia -20.0 | Rourke 3.0 | Kit -3.8 | Nils 13.2 | Beatrix 8.0 |
| 5 Society | 7.5 | Ingrid -0.5 | Casper -5.8 | Odile 2.8 | Marek -2.8 | Thane -1.2 |
| 6 Vault | -1.6 | Solveig 2.0 | Emil -4.8 | Petra -0.3 | Auguste -1.4 | Wren 6.0 |
| 7 Whale | 0.5 | Bram -4.1 | Nikita 3.8 | Hollis -3.6 | Zaid -3.0 | Lucia 6.4 |
| 8 Nosebleeds | 1.9 | Adair -5.5 | Roshan 1.7 | Yvette -3.6 | Colm -0.6 | Ines 6.1 |

The sinks are still where the targets ask for them: two at the Kitchen, two at the Back Room, one at the Grind, one at
the Club, none from High Society up. No seat goes all in preflop in as much as 0.05% of hands. One constraint broke:
Bruno reads -31.6 on this seed, past the -30 floor that says a sink is a person and not a fountain, because a loose
tilter who now calls his draws down pays for all of them. It is recorded rather than retuned: draws changed no cast
knob, and a knob pass to bring Bruno back over the floor belongs to whatever increment next touches the casts.

Rungs 6, 7 and 8 are close together because that is the brain's ceiling and the tuning found the edge of it. The hero
has no flaw to exploit and no room can out-play him by much, so what separates the top three is small, and after draws
it is smaller and no longer ordered even on the six-seed mean. The ordering that is the design holds from the Kitchen
down to the Vault; above the Vault there is one room, played three ways.

Cast means from `npm run bots:stats -- 2000 1 <tableId>`, the five regulars, the harness guest excluded. Read at
authoring time, not asserted; these move whenever a constant in sections A to I does.

| Rung | VPIP | PFR | showdown | tilted |
|---|---|---|---|---|
| 1 Kitchen | 29.9% | 16.0% | 10.9% | 11.2% |
| 2 Back Room | 25.9% | 11.9% | 10.8% | 6.8% |
| 3 Grind | 20.3% | 11.4% | 6.9% | 5.0% |
| 4 Club | 18.1% | 13.0% | 3.3% | 4.3% |
| 5 Society | 19.9% | 15.3% | 3.2% | 3.0% |
| 6 Vault | 17.6% | 14.7% | 2.2% | 2.0% |
| 7 Whale | 17.3% | 15.2% | 2.2% | 1.6% |
| 8 Nosebleeds | 17.2% | 15.4% | 2.0% | 1.1% |

Under the bluff cap the top rooms are tight and aggressive rather than wide: VPIP falls from 29.9% to 17.2% and PFR
holds near 15% while the showdown rate collapses from 10.9% to 2.0%. That is the whole difference between the bottom of
the ladder and the top in this brain. What keeps the top rooms from being the dead nit rooms of the first cut is
stickiness: the ladder's stickiness still falls all the way up, from 0.64 to 0.45, but it never goes near zero, and
that is what holds the pot at 11 BB with a 17% range. Draws moved this table only where they should: VPIP and PFR are
preflop and did not move, and the showdown rate is up at every rung because bots now play their draws to the river.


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
- The behavioural cases, two of `ladder-study`'s heroes in seat 0 against three rooms for 30000 seeded hands through `test/bots/simulate.ts`, lazily on the first test that asks: the Nosebleeds' mean pot is at least 10 big blinds (measured 11.9), the station hero loses at least 20 BB/100 at the Nosebleeds (measured -39.9 here, -32.2 on the six-seed mean at 50000 hands), and no seat in any of the three goes all in preflop in as much as 1% of hands. Each margin is several standard errors inside what is measured. The solid hero's Kitchen-over-Nosebleeds margin was asserted through the retune and is not any more: it is 11.7 BB/100 on the six-seed mean and a single 30000-hand seed cannot see it, so it is read from the tables above and protected by the deterministic shape.
- The Kitchen contract test (`test/bots-stats.test.ts`) is unchanged and still green through both retunes. Kitchen's knobs moved again in the second one (Doyle, Sam and Yuki all got stickier) and every band still holds; no band was re-derived.
- The walk: Back Room's faces and blurbs on the screen, one hand that reads like a blurb, then the lobby again.

### Decisions

- Five fixed per table rather than eight with rotation: rotation is content plus a draw; the room being different is the thing to test first.
- The records name a sitting's bots, the cast names a fresh sitting's: one truth for a persisted fact, and no migration.
- Deterministic knob assertions rather than a stochastic climb assertion: a single-seed strict inequality on eight means is a coin flip dressed as protection; the knobs are what the design controls. The behavioural cases pin only what sits several standard errors outside a seed's noise (the station criterion, the top room's pot, no stack-offs), and the tables above are the read that catches an authoring mistake no assertion would.
- The play layer takes a function for the bot ids rather than importing the cast: it stays a layer below the bots, and the app is where tables meet casts.


## Not yet

Cast rotation (eight per room, five drawn); a visible tilt cue; server-side verification would need the bots' inputs, mood included. Multiway adjustment, backdoor draws, boat draws, equity against a range, art, opponent modelling, per-bot history.

## Decisions

- Chen for preflop: published, tiny, good enough for "does this hand belong in a range". The tie-break is the smallest thing that removes its ties without changing its ordering.
- Price and commit instead of a raise count: the view has no raise count, and commitment is the thing the stack-offs violated.
- The bar is bounded rather than the price weight being kept small. A small weight made stickiness decoration; the bound is what lets both be real.
- The stack cap is one rule on every street rather than a preflop special case, and it gates crossing rather than staying, because a bot that folds after committing half its stack is worse than one that never committed it.
- Constants are tuned to spots and orderings, never the reverse: the spots are what a poker player would recognise as right, and they do not move.
