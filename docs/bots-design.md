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
}
```

All five in `[0, 1]`, all required; `validateProfile` iterates every knob (finite and in range). Tilt and positional awareness are later knobs.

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
- `test/bots-stats.test.ts` runs the same harness for 1500 hands, lazily on the first test that asks, and asserts the contract a retune must keep: VPIP inside Mel 5..20%, Doyle 12..30%, Rita 18..38%, Sam 32..60%, Yuki 42..72%; VPIP strictly ordered Mel < Doyle < Rita < Sam < Yuki; PFR/VPIP at least 0.5 for Doyle and Yuki and at most 0.35 for Sam; preflop all-in under 1% each at 150 BB; Sam's showdown rate the highest of the cast.
- `test/table.test.ts` and `test/play.test.ts` bust bots to exercise refills; those spots use `randomAction` with a think time drawn from the same rng, so replay still has the `thinkMs` channel to reproduce.

## Not in this increment

Tilt, positional awareness, draws and multiway adjustment, the other seven tiers, art, equity calculation, opponent modelling, per-bot history.

## Decisions

- Chen for preflop: published, tiny, good enough for "does this hand belong in a range". The tie-break is the smallest thing that removes its ties without changing its ordering.
- Price and commit instead of a raise count: the view has no raise count, and commitment is the thing the stack-offs violated.
- The bar is bounded rather than the price weight being kept small. A small weight made stickiness decoration; the bound is what lets both be real.
- The stack cap is one rule on every street rather than a preflop special case, and it gates crossing rather than staying, because a bot that folds after committing half its stack is worse than one that never committed it.
- Constants are tuned to spots and orderings, never the reverse: the spots are what a poker player would recognise as right, and they do not move.
