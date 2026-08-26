# Bots design: one brain, five regulars

## Purpose

The first walk found the table right and the bots wrong: they stack off 150 big blinds preflop with one pair, re-raise each other to $81 with nothing, and bet $8.33. This increment makes the baseline play poker and gives the Kitchen Table its five regulars, each a readable character. Overview section 5 is the spec; this is its first, smallest realisation.

## What matters

1. A bot's decision must answer to the price and to its stack. Folding a weak hand to a raise, and not putting a whole stack in with a medium one, are the two behaviours whose absence made the walk absurd. Everything else is refinement.
2. Sizes must look like a person chose them.
3. Characters must be real in the play: a blurb says "calls too much" and the stats prove it.
4. The engine stays pure and `decide(profile, view, rng)` keeps its signature.

## Why the current bot is a maniac

`decide` compares a strength estimate to a looseness threshold and, above it, raises to 3x the current bet with probability `aggression`, otherwise calls. It never looks at what continuing costs and caps nothing against the stack. 8-8 scores 0.83 preflop and clears every threshold, so five bots above threshold escalate until someone is all in. The fix is the two missing inputs, price and stack, not more cleverness.

## The baseline

One function. The constants below are starting points; the spot tests are the oracle, and the constants are tuned until the spots and the orderings hold.

### Strength, 0..1

- Preflop: the Chen formula, published and independent of this code, scaled by 20 and floored at 0. A-A 1.0, K-K 0.8, Q-Q 0.7, A-Ks 0.6, 7-2o 0.
- Postflop: from `evaluate`'s category, with pairs graded against the board because that is where the bar lives. High card 0.15; pair below the board's top card 0.4, pair of the board's second card 0.5, top pair or an overpair 0.65, each plus a kicker tie-break up to 0.05; two pair 0.75; trips 0.82; straight 0.88; flush 0.92; full house and better 0.97 and up. No draw bonus and no multiway discount in this increment; they are tuning-pass candidates if the harness shows a gap.

### Price and commitment

Read from the view: `me = view.seats[view.seat]`, `toCall = legal.call ? legal.call.to - me.streetCommitted : 0`.

- `price = toCall / (view.pot + toCall)`. `view.pot` already includes the bet being faced, so a pot-sized bet is a price of one third.
- `commit = toCall / me.stack`, against the remaining stack.

### The bar

```
base     = 0.395 - 0.28 * looseness
bar      = base + 0.05 * price * (1 - stickiness) + 1.15 * commit
raiseBar = bar + 0.016 preflop, bar + 0.15 postflop
```

Tuned to loose low-stakes ranges on the 2,000-hand harness, with the spots as the oracle. Chen is an
integer scale, so preflop the bar only bites in steps of 0.05, and the five bars are placed one Chen
point apart: the ranges they open are 15%, 23%, 34%, 52% and 61% of dealt hands before anyone folds
to a raise. That quantization sets the shape of the rest. The price weight has to stay small, because
a large one lets stickiness reorder the cast: Sam's 0.9 against Yuki's 0.4 pulls harder than the 0.15
of looseness between them, and Sam ends up looser than Yuki. So commitment does the folding, and what
keeps a bot out of a big pot is the share of its stack the call costs rather than the pot odds. The
commit weight is set by the tightest spot it has to pass, Mel folding bottom pair to a half-pot bet,
and it is what still lets Sam call that same bet.

Preflop the raise margin is one small step rather than 0.15, because Chen is already a raise-or-fold
scale: Doyle raises the whole range he plays, and only Rita's bottom Chen point is a call. The window
that does both is narrow, roughly 0.013 to 0.019, because the gap between Doyle's bar and Rita's is
slightly under one Chen point. Move `BASE` or `BASE_LOOSENESS` and this margin has to be re-derived.

- `strength < bar`: check if free, else fold (unless a bluff fires, below).
- `strength >= raiseBar` and `rng.next() < aggression`: raise or bet.
- Otherwise call or check.
- Preflop stack rule, the rule that ends the stack-offs: with the board empty and the bot holding at least 20 big blinds, continuing or raising may not take the bot past 40% of its stack unless `strength >= 0.78` (A-A and K-K). A raise that would is not made; the bot calls instead if the bar allows, else folds. A call that would is folded. Postflop the `commit` term does this job by degrees, so a set calls a shove and bottom pair does not.

### Bluff

Postflop, no bet to face, at most two live opponents, `strength < bar`: bet with probability `bluff`. A bluff never fires into a bet.

### Sizes

- Preflop open: 3 BB plus 1 BB per limper. Facing a raise: 3x `currentBet`.
- Postflop bet: two thirds of the pot. Raise: 2.5x `currentBet`.
- Snap to the nearest 0.5 BB, `Math.round` to integer cents, clamp to the legal range. A size above 80% of the stack becomes the legal max, because a person shoves rather than leaving crumbs. Preflop the stack rule is applied to the snapped size before the clamp: if the size would break it, no raise.

### Timing

`thinkMs = 400 + 1200 * pace + rng.int(300)`, plus `rng.int(3000 * pace)` when the decision is marginal (`|strength - bar| < 0.08` or `|strength - raiseBar| < 0.08`). One knob drives both speed and tanking; the client already waits on `thinkMs`.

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

All five in `[0, 1]`, all required; `validateProfile` iterates every knob (finite and in range). Every profile literal in `src`, `test`, and `app` is updated in the same commit. Tilt and positional awareness are later knobs.

## The Kitchen Table cast

`src/bots/cast.ts`: the five regulars with a name, a one-line blurb, and a profile that agrees with it. `app/table/bots.ts` becomes an import of it.

Bot ids are persisted identity: they sit in every saved hand record and `resume` refuses a record whose seat ids differ. They stay exactly `bot-mel`, `bot-doyle`, `bot-rita`, `bot-sam`, `bot-yuki`, and a test pins the list. Changing one is a migration, not an edit.

| Name | Blurb | looseness | aggression | bluff | stickiness | pace |
|---|---|---|---|---|---|---|
| Mel | Folds all night and shows you aces when she finally plays. | 0.1 | 0.3 | 0.0 | 0.2 | 0.35 |
| Doyle | Raises when he plays and plays only what he can raise. | 0.3 | 0.8 | 0.1 | 0.4 | 0.45 |
| Rita | Solid, patient, hard to read. | 0.45 | 0.5 | 0.08 | 0.5 | 0.6 |
| Sam | Will call you down with anything that touched the board. | 0.7 | 0.15 | 0.03 | 0.9 | 0.15 |
| Yuki | Bets, bets again, and sometimes has it. | 0.85 | 0.85 | 0.25 | 0.4 | 0.2 |

## Tests, with oracles the code does not own

- Chen against its published values, before scaling: A-A 20, K-K 16, Q-Q 14, A-Ks 12, A-Ko 10, J-Ts 9, 7-2o −1, and a few more transcribed from the published rule, not from memory.
- Hand-authored spots through `start`/`play`/`playerView`, every cast member unless named. Folds: 7-2o facing a 3-bet; 8-8 facing a 150 BB shove; Mel with K-high facing a pot bet; bottom pair facing a shove, for everyone including Sam. Calls: A-A facing a 4-bet (and K-K); an overpair facing a fifth-pot flop bet, for everyone; a set facing a pot-sized turn shove, for everyone; a flush facing a half-pot river bet; Sam with bottom pair facing a half-pot bet. Bluff: Yuki checked to heads up with nothing bets on some seeds, Mel never. The existing pair boundary test (`test/bots.test.ts`, aces call and nines fold on J-5-3 facing a fifth-pot bet) is restated in these terms and kept.
- Structural, in the random legality loop: every emitted size is integer cents and either snapped or the legal min or max; preflop, no decision takes a bot past 40% of its stack unless its strength is at least 0.78, checked with the exported strength function.
- `scripts/bot-stats.ts` over the harness in `test/bots/simulate.ts`: the cast plus one extra seat play N seeded hands with `decide` for every seat and print per-profile VPIP, PFR, preflop all-in rate and showdown rate. This is the tuning tool; its absolute numbers are read, not asserted.
- `test/bots-stats.test.ts` runs the same harness for a few hundred hands and asserts only what tuning must never break: VPIP ordered Mel < Doyle < Rita < Sam < Yuki; PFR ≤ VPIP for all; PFR/VPIP Doyle > Sam; preflop all-in rate below 1% for everyone at 150 BB; showdown rate above a floor for Sam so the bots still pay off.
- `test/table.test.ts` and `test/play.test.ts` bust bots to exercise refills; those spots use `randomAction` or a scripted all-in, never `decide`, and their assertions are not weakened.

## App

- `app/table/bots.ts` imports the cast; names come from it.
- Tapping a bot's name shows its blurb in one line under the table. One state variable.

## Commits

1. The brain: `decide`, profile, Chen, spots, structural checks, `docs/engine-design.md` pointer.
2. The cast, the app repoint, the harness and its test, the id-freeze test, `docs/status.md`.
3. The blurb tap.

## Not in this increment

Tilt, positional awareness, draws and multiway adjustment, the other seven tiers, art, equity calculation, opponent modelling, per-bot history.

## Decisions

- Chen for preflop: published, tiny, good enough for "does this hand belong in a range".
- Price and commit instead of a raise count: the view has no raise count, and commitment is the thing the stack-offs violated.
- The stack rule is preflop only and a single threshold, because the failure it prevents is gross; postflop the commit term does it by degrees.
- Constants are tuned to spots and orderings, never the reverse: the spots are what a poker player would recognise as right, and they do not move.
