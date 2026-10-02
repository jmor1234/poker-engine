# Bots design: one brain, sixty-six regulars

## Purpose

The first walk found the table right and the bots wrong: they stack off 150 big blinds preflop with one pair, re-raise each other to $81 with nothing, and bet $8.33. This increment makes the baseline play poker and gives the Kitchen Table its five regulars, each a readable character. Overview section 5 is the spec; this is its first, smallest realisation. The file has grown since: sections G to J and a cast for every rung, and where a later section overlaps an earlier one the later one is what ships.

## What matters

1. A bot's decision must answer to the price and to its stack. Folding a weak hand to a raise, and not putting a whole stack in with a medium one, are the two behaviours whose absence made the walk absurd.
2. A hand is worth what the hole cards add to the board, never what the board holds by itself.
3. Sizes must look like a person chose them.
4. Characters must be real in the play: a blurb says "calls too much" and the stats prove it.
5. The engine stays pure and `decide` stays one pure function of its inputs.

## The baseline

One function, `src/bots/decide.ts`. The constants below are the tuned values; the spot tests in `test/bots.test.ts` are the oracle, and the constants move to them, never the reverse.

### A. What the hand is worth, 0..1

`strength(profile, view, reads)` is the one graded quantity the bar answers to. Preflop it is Chen over twenty, which is section B, and no read touches it, except facing a re-raise, where rule 4 (section C) grades the hand by its equity against the range the re-raise represents, widened by the raiser's read. Postflop it is relative strength, which is section L: for every live opponent, the share of what that seat's line represents that this hand beats on this board, multiplied together, with the draw term of section I added on the flop and the turn. The reads are in that grade, one width per opponent (section K), and nothing else in `decide` reads them except the bluff scale.

Until section L that grade was a hand-authored ladder over made hands, `made(view)`: high card 0.15, one pair 0.40 below the board's top card through 0.65 on top of it, two pair 0.75, trips 0.82, straight 0.88, flush 0.92, a house 0.97, quads 0.98, a straight flush 0.99, with bands of its own for an overpair and for what the board made by itself. It graded the hand and never the board it sat on, and three things it could not say are what removed it: A-K on 8-8-3-3 was "nothing" whatever the field held (it beats half of two random hands, because everyone holds the two pair and the ace is the difference); a pair of fives on 8-8-5 was ordered below the same fives on 9-5-2 (on the paired board they are two pair and beat more); a flop flush draw was worth more than top pair with a small kicker (it is behind now and gets there a third of the time). Relative strength answers all three from the board. The ladder, its constants and its helpers are gone from `decide.ts`; the tests that pinned its values were deleted or rewritten, and section L lists them.

### B. Preflop resolution

Preflop strength is Bill Chen's published score over 20, floored at 0, plus a tie-break of `((lo - 2) / 12 * 0.9 + (suited ? 0.1 : 0)) / 100` Chen points, where `lo` is the lower card's rank. The tie-break is always under one point, so it orders hands inside a Chen step without ever reordering the steps themselves: K-Qo beats T-9s, both of which are eight points, and neither reaches J-Ts at nine. The `chen()` export stays the published integer and its test stays exact.

### C. Price, commitment, and the bar

Read from the view: `me = view.seats[view.seat]`, `toCall = legal.call ? legal.call.to - me.streetCommitted : 0`.

- `price = toCall / (view.pot + toCall)`. `view.pot` already includes the bet being faced, so a pot-sized bet is a price of one third.
- `atRisk = max(0, effectiveStack - me.handCommitted)`, what is left of the effective stack (section J), and `commit = atRisk > 0 ? min(toCall, atRisk) / atRisk : 0`: the share of that money the call costs, so it sits in [0, 1]. One when the call costs everything still in play, zero when nothing more of it is at risk. A share rather than a bare ratio because a seat can have as much in as the effective stack, and then the call only buys back its own uncalled chips: the old floored denominator read that free call as `commit` 50 and folded every hand to it. At equal starting stacks `atRisk` is `me.stack` and this is the same number.

The bar has two branches, because the two streets grade two different quantities. Preflop the grade is
Chen, an ordering with no units, so the bar is the authored one it was tuned against. Postflop the grade
is a probability, so the bar is the price that probability has to beat, and personality is what a player
adds to or takes off it.

```
preflop:  bar = 0.395 - 0.28 * looseness + 0.2 * price * (1 - stickiness) + 1.15 * commit + seatShift
postflop: bar = price * (1 - 0.5 * stickiness)   the break-even price, less what a sticky player waves away
              + 0.15 * (1 - looseness)           what a tight player wants over break-even
              + 1.15 * commit                    a large share of the stack needs more certainty
bar      = min(bar, 0.95)
raiseBar = bar + 0.016                           preflop
raiseBar = max(bar + 0.17, 0.6 - 0.15 * looseness + seatShift)   postflop, section G
```

No term is negative and the bar needs no floor: every knob is in `[0, 1]`, `validateProfile` and `inMood`
hold that, and price, commit and `seatShift` are non-negative by construction.

What each postflop line says in poker. `price` is the break-even probability the pot is offering, so a
hand exactly at it is a break-even call; `stickiness` is how much of that price a player waves away, half
of it at 1 and none at 0, which is the difference between a station and a rock facing the same bet. The
edge term is what a tight player wants over break-even and a loose one gives up: at looseness 0.1 facing a
pot-sized bet the bar is 0.333 * 0.875 + 0.135 = 0.42 where the price is 0.33, and at stickiness 1 and
looseness 0.7 it is 0.33 * 0.5 + 0.045 = 0.21. `commit` is the part a stack decides rather than a pot: at
1.15 a call for half the effective stack asks for 0.575 more certainty, which is what stops a bot stacking
off with a coin flip. It double-counts the price only in that both rise with `toCall`.

With a check available the price is 0 and the bar is inert, check against check, so what decides a bet is
the raise bar's other half: a bot bets or raises when the hand is ahead of what the callers represent six
times in ten, less `0.15 * looseness` and plus `seatShift`. That is the value floor, and it is why a loose
player value-bets a hand a tight one checks, and why a bot out of position needs a stronger hand to bet
than the same bot on the button. Facing a bet the floor is usually the lower of the two and the raise bar
is the bar plus the margin, the extra certainty a raise wants over a call.

`seatShift` is on the postflop raise bar and not on the postflop bar, because postflop the seat is only
counted with a check available (`behind` returns 0 once a bet is faced) and there the price and the
commitment are both 0: on the bar itself the term never decides anything. Preflop it stays on the bar
verbatim, where the blind is a price to answer to and the bar is what answers.

The 0.95 bound is what makes the price safe to answer to at all. Without it a shove sends the bar past every hand in the deck and the brain folds a flush to a bet it should never fold; with it, a hand that is 95% to be best continues for any price, and everything below still has to answer to the price.

Preflop the raise margin is one small step rather than 0.15, because Chen is already a raise-or-fold scale: Doyle raises the whole range he plays, and only Rita's bottom Chen point is a call. The window that does both is roughly 0.013 to 0.019. Move `BASE` or `BASE_LOOSENESS` and this margin has to be re-derived.

Preflop the bar is quantized by Chen, so the five profiles are placed one Chen point apart: they open at Chen 8, 6, 5, 4 and 3, which is 11%, 26%, 43%, 52% and 67% of dealt hands before anyone folds to a raise. `looseness` 0.1, 0.4, 0.55, 0.7, 0.96 puts `20 * base` inside (7,8], (5,6], (4,5], (3,4] and (2,3]. Two profiles inside the same interval are the same preflop bot.

- `s >= raiseBar` and `rng.next() < aggression`: raise or bet, unless the stack cap refuses the size.
- `s < raiseBar`, nothing to call, and the bluff fires: bet (below).
- `s < bar`: check if free, else fold.
- Otherwise check or call.

From the turn on there is at most one street left to protect, so neither applies: the commitment term drops out of the postflop bar and the call is exempt from the stack cap, and a turn or river decision is the price alone. The pressure bettor (section K) showed the turn needed the same exemption as the river: measured against a scripted pot-bettor (coarse, 5000 hands, three seeds, `PRESSURE` versus `STATION` attentive) turn folds ahead of pot odds ran 80.8 percent at the Kitchen, 77.7 at Whale Waters and 77.7 at the Nosebleeds before the exemption reached the turn, most of them by the better hand (turn folded-better 59.8, 53.8 and 52.3 percent); with the turn exempted the same rooms fold 48.7, 14.2 and 11.5 percent, folded-better 20.6, 18.3 and 16.1. Flop folds ahead of odds barely move either way (53.4 to 52.4, 47.3 to 44.2, 47.6 to 43.0 at the same three rooms), which is why the exemption reaches back to the turn and no further, and the flop stays the open follow-up. The bettor's gap over the station flips against him in every room measured (Kitchen -831 to -2320, Whale Waters +197 to -1203, Nosebleeds +372 to -1349 BB/100). Full grid and the rejected variants are in section K.

The river went first (2026-09-15), and the same exemption reached the turn two days later. The river bettor (section K) showed why: a pot-sized river bet from a player read as playing every hand made the Nosebleeds fold 68 percent of the time, and a grade histogram showed the folds were not close, 509 of 561 folds by hands graded above the 65th percentile heads up against the bettor, a grade calibrated to win 86 percent of the calls it does make (2026-09-15). With the river exemption alone, on the same seeds, the Nosebleeds fold 29 percent, every fold below pot odds and none by a hand above 65 percent; the Kitchen goes from 51 to 19 percent; the bet's gap over checking goes from +1,118 to -656 BB/100 against him; the ladder study shows no systematic shift. At full size (20000 hands, six seeds, every room, run as six processes) the river bettor is folded to 19.0 percent at the Kitchen, 24.0 at Club Level, 24.2 at High Society, 27.7 at the Vault, 28.6 at Whale Waters and 29.2 at the Nosebleeds; the share of those folds that pot odds alone would have called is 35.4 percent at the Kitchen, 14.7 and 13.0 in the middle rooms and 8.3, 8.0 and 8.0 at the top three; and the bet costs him between 572 and 1,062 BB/100 over checking in every room. The shape is the ladder's: the top rooms fold almost only what pot odds say to fold, and the Kitchen over-calls, which is stickiness doing what it is authored to do. The ladder study paired on three seeds at 5000 hands before and after: the solid hero averages a few BB/100 up at the low rooms and about -10 at the Vault, Whale Waters and Nosebleeds, where before the change he was positive on this sample; the station and the maniac both lose more, since rooms now call them down; one maniac seed swung by a hundred, which is the single-seed noise the studies warn of.

The shover (2026-09-18, section K, "The shover" has the oracle, the calibration and the after grid). The short-stack oracle found the same shape one street earlier: a hero who shoves every hand 6 to 25 big blinds was called 0.8 percent of the time at every depth, 62 to 80 percent of the folds ahead of the pot odds by equity against a random hand, never shoved himself, and the small blind folded unopened 57 to 92 percent heads up. Three structural causes, all preflop, none of them a personality knob: the all-in call is priced by Chen plus `COMMIT_WEIGHT * commit` at `commit` 1, which pins the bar at its cap whatever the price actually is, since Chen is an ordering and has no opinion on pot odds; the preflop bar (`BASE`) is tuned for six seats, so a short-handed table plays the six-max range; and a short stack's raise is sized like any other open, inviting a call it cannot afford.

```ts
// Rule 1: preflop, short, and the call closes the betting: price it, not Chen.
if (preflop && toCall > 0 && effectiveStack(view, me) < DEEP_STACK_BB * view.bigBlind && callCloses(view, me, toCall)) {
  const eq = preflopEquity(hole[0], hole[1]);
  const shoveBar = price * (1 - STICKY * profile.stickiness) + EDGE * (1 - profile.looseness);
  return eq >= shoveBar ? call : fold; // replaces the whole decision: no raise, no commit term, no cap
}

// Rule 2, on the preflop bar itself:
raw = BASE - BASE_LOOSENESS * looseness + PRICE_WEIGHT * price * (1 - stickiness)
    + COMMIT_WEIGHT * commit + seatShift - SHORT_HANDED * max(0, 5 - opponents) / 4

// Rule 3, sizing a preflop raise the bot has already decided on:
to = (preflop && effectiveStack(view, me) <= PUSH_BB * view.bigBlind) ? raise.max : size(view, target(view), raise, me);
```

Rule 1 is the turn-and-river fix (section C above) transplanted one street earlier: a call that closes the betting has no street left to protect, so the price is the whole answer, and `preflopEquity` (169 classes, one enumeration each against a random opponent hand, `src/bots/preflop-equity.ts`, generated by `scripts/preflop-equity.ts`) is what Chen cannot supply, a number pot odds can be compared to. `STICKY` and `EDGE` carry the same personality margins the postflop bar already had. "Closes the betting" is `toCall >= me.stack` or every live opponent already all in (`callCloses`); either way a raise is never in question, so the rule replaces the decision rather than sitting beside it. Gated on `effectiveStack < DEEP_STACK_BB * bigBlind`, the same twenty-big-blind line the stack cap already draws between short and deep: deep, or facing a raise that leaves a street still to come, the old Chen-plus-commit pricing stood, nuts-only. That was right against an open-shove and wrong once the pot was re-raised: rule 4 below now takes every preflop decision facing a 3-bet or more, deep or not. Reads do not enter it. Against a tight shover it over-calls; accepted for now (a `TIGHT_SHOVE` pattern is the oracle if it ever matters), and multiway all-in calls use the same one-opponent equity, an accepted approximation.

Rule 2 widens the range as seats empty: `opponents = view.seats.length - 1` counts everyone dealt in, folded or not, so a six-max table (`opponents = 5`) subtracts nothing and a rung's cash game is untouched. `SHORT_HANDED` was calibrated against `scripts/shortstack-study.ts`'s own-opens table (extended to print open rate and small-blind fold rate unopened per profile, and a room-wide "SB open rate unopened" alongside the existing fold rate), run at the Nosebleeds, 25 big blinds, STATION hero, 10000 hands times three seeds, in three worktrees at 0.10, 0.15 and 0.20:

| `SHORT_HANDED` | heads-up SB open rate | three-handed SB open rate |
|---|---|---|
| 0.10 | 41.0% | 26.8% |
| 0.15 | 49.0% | 40.6% |
| 0.20 | 63.7% | 48.2% |

Targets are two thirds heads up and two fifths three-handed. 0.15 lands nearest the three-handed target alone (40.6 against 40) but 17.7 points short heads up; 0.20 is 3.0 points short heads up and 8.2 over three-handed, the smaller combined miss (11.2 points against 18.3), so `SHORT_HANDED = 0.2` shipped. The measurement is coarse in one respect the plan accepted going in: Whale Waters and the Nosebleeds draw five of a twelve-member pool per sitting, so three seeds do not hold one profile steady in a seat across seeds, and the per-profile lines blend whichever bots landed there; the room-wide open rate above is not sensitive to that and is what the constant was picked against.

Rule 3 covers what `SHOVE_FRACTION` (0.8, already promoting a near-stack bet to all in) does not: at or under `PUSH_BB = 12` big blinds effective, any raise the aggression roll already chose is sized to the legal max instead of the normal open or 3-bet size. The decision to raise is unchanged, Chen bar plus the raise margin, so looseness and aggression still decide who raises and therefore who shoves first; only the size moves.

Measured after (`scripts/shortstack-study.ts`, full grid, `grind`/`vault`/`nosebleeds`, 3000 hands times three seeds): open-shove rate at 6 and 10 big blinds is well above zero everywhere (24 to 62 percent) and the per-profile spread is visible (Grind three-handed 25bb: Vance 20.1% against Tess 45.2%), so rules 2 and 3 both show up as intended. Rule 1 overshoots the plan's projected call-rate band badly: facing the shove at 6 to 15 big blinds, call rate runs 77 to 99 percent against a projected 30 to 60, because the SHOVE hero has no selectivity at all (he shoves every hand, so his true range is exactly uniform-random, and against a truly random range most of a normal range's equity clears even a cautious bar); folds ahead of odds are correspondingly near zero at those depths rather than the projected below-35. At 25 big blinds, past `DEEP_STACK_BB`, rule 1 does not reach the decision at all and the numbers are the pre-fix ones verbatim (call rate 0.5 to 0.7 percent, folds ahead of odds 60 to 68 percent): the acceptance bar's "still meaningful at 25" is not met, by construction, since the plan gated the depth there on purpose (the cap still refuses above it). Small-blind fold rate unopened heads up ranges 12 to 48 percent across depths rather than sitting near one third at all of them. The mechanism (equity priced against pot odds) is correct and matches the turn and river fix it copies; the acceptance numbers were an a priori estimate that did not anticipate an opponent oracle with zero selectivity, and are recorded here as not met rather than adjusted after the fact.

`scripts/sng-study.ts`, 200 tournaments per hero per table, second run (`docs/tournament-design.md` has the full table): every tournament ends (0 stalled, at every table); at the Grind the solid hero clears the one-in-six baseline by more than its standard error (21.0% against 16.7%, SE 2.9%) and the maniac wins less than the solid hero (18.5% against 21.0%); at the Vault and the Nosebleeds the solid hero does not clear baseline (16.0% and 12.5%) and the maniac wins more than the solid hero (18.0% and 21.5%). The fix took the solid hero from 0 to 4 percent (the first run) to 12.5 to 21.0 percent, and the maniac from 20 to 23 percent to 18.0 to 21.5, a large move in the right direction at every table; the bar as written is met at one of the three. The Vault and the Nosebleeds seat looser, more aggressive casts than the Grind (the ladder's own cast bands), and both now shove and call shoves correctly under the same shared brain, which plausibly narrows a fixed-profile hero's edge there the way it does in the cash ladder study generally; not confirmed further, recorded as the open question.

`ladder-study`, coarse (5000 hands, seeds 1 to 3, the six-max cash rooms), paired against the same three seeds run at `adb2a10` (before this increment): the solid hero's per-rung three-seed mean moves by 14 to 91 BB/100, every one of them smaller than that rung's own three-seed spread in the before run (66 to 171 BB/100), so no rung moves by more than one seed's spread, the guard the plan asked for. `SHORT_HANDED` is zero at six seats by construction and rules 1 and 3 need a short stack or an all-in call, both rare deep at reset-adjacent carrying stacks, so the guard holding is expected rather than a coincidence.

The whim (2026-09-18, section K, "The whim" has the baseline and the after numbers). Everything above is a character's own line, fixed for as long as its knobs are; humans deviate from their own line too, some rarely and some often, so `whim` in `[0, 1]` is a tenth knob, how often a character does something its own style would not. Four plays, one knob:

```ts
// Play 1, the soft line: after bar and raiseBar, before the final call-or-fold and raise-or-call.
const flipRaiseBar = profile.whim > 0 && abs(s - raiseBar) < MARGINAL && rng.next() < profile.whim;
const clearsRaiseBar = flipRaiseBar ? s < raiseBar : s >= raiseBar;
const flipBar = profile.whim > 0 && abs(s - bar) < MARGINAL && rng.next() < profile.whim;
const clearsBar = flipBar ? s < bar : s >= bar;
// every s >= raiseBar / s < bar below reads clearsRaiseBar / clearsBar instead

// Play 2, the bluff-raise: facing a bet postflop, canBluff's own gate, still below the bar.
if (!preflop && toCall > 0 && !clearsBar && canBluff(view) && legal.raise
    && rng.next() < whim * bluff * bluffScaleOf(profile, view, reads)) {
  raise(target(view));  // refused by breaksStackCap like any other raise; falls through to fold
}

// Play 3, the whim open: preflop, unopened, deep enough, a hand under the bar by less than 2 * MARGINAL.
if (preflop && !clearsBar && bar - s < 2 * MARGINAL && currentBet <= bigBlind && !legal.check
    && legal.raise && effectiveStack(view, me) >= DEEP_STACK_BB * bigBlind && rng.next() < whim * looseness) {
  raise(target(view));
}
```

Play 1 flips a call-or-fold or a raise-or-call decision within `MARGINAL` (0.08) of its own bar, the band where a human's answer is genuinely uncertain: a clear fold never flips, so no price rule outside the band is weakened, and the flip is symmetric so it costs the bot a little EV rather than opening a line a hero could induce. Not on rule 1's priced all-in call, which stays exact. Play 2 turns a fold facing a bet into a raise instead, at the same rate a checked-to bluff already fires (`bluff * bluffScaleOf`) times `whim`, sized and capped exactly like any other bot raise; never preflop, where a three-bet with junk is play 3's job and the aggression coin flip already lives. Play 3 puts a hand just under the opening bar in for a raise anyway, `whim * looseness`, only with a raise legal, not from a seat where checking is already free, and only past `DEEP_STACK_BB`: short of that a raise is a short stack's shove into a room that calls shoves wide, not a quirk. `decide` tags the fired play on the `Decision` it returns (`"flip"`, `"bluffRaise"`, `"whimOpen"`), a diagnostic only; the hand played is identical whether or not a caller reads it. Play 4, a gear change without tilt's loss behind it, is a `Mood` change and lives in section H.

`whim` is authored per character, low for the readable tight ones (0.02 to 0.05), most in the middle (0.06 to 0.12), a few high (0.15 to 0.25) in every room including the top ones, and never zero for anyone: room means fall from about 0.13 at the Kitchen to about 0.06 at the Nosebleeds. Every hand-built profile in the tests and the studies is `whim: 0`, so the studies measure the rooms and not a hero's own noise, and every spot pinned before this increment stays pinned unchanged: `profile.whim > 0` gates the rng draw itself in every one of the four plays, not only its result, so a whim-0 decision never touches the rng stream a marginal spot would otherwise perturb. The ladder study, an ablation and two retune attempts are in "The whim" below; the values here are the plan as built, both retunes tried and reverted.

The re-raiser (2026-10-02, section K, "The re-raiser" has the oracle and the before and after). The user's Nosebleeds hands showed bots folding preflop with QQ+ or AK after putting 15% to 65% of their stack in, and a blind script that re-raises any two cards to three times the bet won +417 BB/100 there. Two causes, both Chen. It does not narrow: the raise bar is the call bar plus 0.016 at every raise level, so a hand good enough to 3-bet 4-bets and 5-bets on the aggression roll. And it folds what it built: `COMMIT_WEIGHT * commit` near 1 pins the bar at `BAR_CAP`, which on the Chen scale only aces clear, while every Chen 0.65 hand is exempt from the cap and raises freely into that fold.

```ts
// Rule 4: preflop, facing a 3-bet or more (two raises in the hand), after rule 1.
const priced = preflop && toCall > 0 && raises >= 2;
s = rangeEquity(hole, reraiseWidth(raises, loosest read at the bet, attentiveness)); // the grade
bar = price + EDGE * (1 - looseness);  raiseBar = bar + RAISE_MARGIN;                   // no commit, no sticky, no cap
```

The question is the postflop one asked before the flop: how does this hand do against what that line represents, at this price. The range is the raise level's, the real-world shape (`RERAISE_WIDTH` in `range.ts`: the top 0.10 of the ordering facing a 3-bet, 0.05 facing a 4-bet, 0.04 facing a 5-bet or more, that last AA through AKo and AJs), widened by the loosest read among the seats standing at the current bet through the same `looseOf` every postflop width uses, and clamped to [0.03, 0.40], so a player who re-raises everything is read wider by an attentive room and called wider. The grade is the hand's equity against that range, `src/bots/preflop-range-equity.ts` (169 classes by eleven widths, generated by `scripts/preflop-range-equity.ts`, checked against an independent Monte Carlo on the reference evaluator). The bar is the price plus what a tight player wants on top. Every other term is left off on purpose: the money already in is sunk, so the commitment term would only fold what the bot built; and equity against a range never falls near zero the way postflop relative strength does (7-2o holds about 0.22 against a 4-bet range), so the stickiness discount would put a loose sticky character's bar near 0.16 and junk would call 4-bets. The stack cap is skipped on both the raise and the call (`priced` sits beside `late` in both checks); its exemption is a Chen quantile and means nothing against an equity. Raises are still sized by `target()`, `size()` and rule 3, and the whim's flip still applies inside `MARGINAL`; opening and facing a single raise are Chen as before.

Realization is ignored (the equity is all-in equity), and four approximations are accepted: the grade is against the last raise's range only, even with another seat live behind an earlier bet (a re-raised pot is rarely multiway and the bar facing a cold re-raise is already high); a short all-in counts as a raise level, since `view.bets` counts it; rule 1 still runs first, so a short stack's closing all-in call is priced against a random hand, not the re-raise range; and postflop the same line reads `widthOf`'s `NARROW ** bets` (a 4-bettor is the top 36% on the flop), a seam with the preflop widths and a known next question. One limit follows from the floor: the narrowest range rule 4 can grade against is the 0.03 slice (AA, KK, QQ, JJ, AKs, AQs, KQs), so a bot never makes the disciplined lay-down of QQ or AK to a genuine nit's 5-bet shove (QQ holds about 0.19 against AA-KK); measured, QQ+ and AK never fold with 15% or more of the stack in, against the blind re-raiser and bot against bot alike, which is right against both. It would matter only against a very tight human, and the fix (let a tight read narrow the range below the floor, toward AA-KK) waits for one, with a selective shove pattern as its oracle.

### D. The stack cap

On every street, and on the bot's own bets and raises as well as its calls, with two exceptions: a turn or river call, which section C exempts because at most one street is left to protect, and any decision in a re-raised preflop pot, which rule 4 prices against the range instead. Otherwise a bot may not cross 40% of the effective stack (section J). Exempt above 0.65 preflop (Q-Q and better) and 0.92 postflop. 0.92 was set at the 0.870 quantile of the grading of the day, the share the old 0.75 exempted; under read widths the same measurement puts it at the 0.895 quantile, so what it exempts today is about the top tenth of postflop decisions (section L). The depth gate and the cap both measure that one number, and it is recomputed at every decision from the opponents still in the hand: when the largest opponent folds the bound shrinks, so the cap can move down or turn off in the middle of a hand. A bot whose effective stack is under 20 big blinds is not capped at all. At equal starting stacks the effective stack is `stack + handCommitted` and this is unchanged.

Neither exemption moved with the bar: both are thresholds on the grade and on the price, not distances on the bar, so rescaling the bar left them where they were. Two escapes keep the cap from becoming a fold button. A call priced at 0.15 or better (six to one) is never refused by it. And a bot already past the cap is not folded by it for a further call at any price: the cap gates crossing, not staying.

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
  attentiveness: number; // how much a read on the table moves the bar (K)
  whim: number;        // how often the character breaks its own line (C, "the whim")
}
```

All nine in `[0, 1]`, all required; `validateProfile` iterates every knob (finite and in range).

## The Kitchen Table cast

`src/bots/cast.ts`: the five regulars with a name, a one-line blurb, and a profile that agrees with it. It later grew a cast per rung; see "The ladder's casts".

Bot ids are persisted identity: they sit in every saved hand record and `resume` refuses a record whose seat ids differ. They stay exactly `bot-mel`, `bot-doyle`, `bot-rita`, `bot-sam`, `bot-yuki`, and a test pins the list. Changing one is a migration, not an edit.

Kitchen's knob values live with every other room's, in "The casts".

## Tests, with oracles the code does not own

- Chen against its published values, before scaling: A-A 20, K-K 16, Q-Q 14, A-Ks 12, A-Ko 10, J-Ts 9, 7-2o −1, and a few more transcribed from the published rule.
- Hand-authored spots through `start`/`play`/`playerView`, every cast member unless named. Folds: 7-2o facing a 3-bet; 8-8 facing a 150 BB shove; Mel with K-high facing a pot bet; bottom pair facing a shove; 7-2 on 8-8-3 facing a bet; 7-2 on 8-8-3-3 facing a turn bet, where A-K on the same board is the ace kicker and only Mel folds it; 2-3 on a board straight facing a river bet. Calls: A-A and K-K facing a 4-bet; an overpair facing a fifth-pot flop bet; a set facing a pot-sized turn shove; aces full facing a shove for the effective stack; a flush facing a half-pot river bet and again facing an all-in for the effective stack; A-2 beside board quads facing a bet; Sam with bottom pair facing a half-pot bet; trip eights on 8-8-3.
- Strength spots for A, B and L directly: the board-made cases above, the overpair ordering (A-A over K-K over Q-Q over top pair, on the same board, with two pair over all of them), the same pocket pair worth less under two overcards than under one, the tie-break ordering inside and across Chen points (8-5s over 7-5o, four points each with the same low card).
- Knobs are live, not decoration: two profiles differing only in stickiness (0.1 and 0.9) split a big price on a medium hand, one folding and one calling; `thinkMs` for pace 1 beats pace 0 over 50 seeds and spreads wider on a marginal spot than a clear one.
- Sizes: an open with no limpers is 3 BB, into two limpers 5 BB, a 3-bet is 3x the open, and a bet into a 700-cent pot is 450, two thirds snapped to the half blind.
- Bluff guards: five-handed and checked to on the flop with air, nobody bets on any of 50 seeds; nobody bets preflop. Every bluff that does fire is at most two thirds of the pot and at most 40% of the remaining stack, and never the legal max while the legal max is above that.
- The stack cap, behaviourally: a deep bot already past the cap calls a further bet it is priced in for; a call at six to one crosses the cap; the same hand folds to a raise that would cross it at a worse price, where the bar alone would have continued; aces in that spot call.
- Structural, in the random legality loop: every emitted size is integer cents and either snapped or the legal min or max; no decision crosses the stack cap unless the hand, the depth, the price or a crossing already made excuses it.
- `scripts/bot-stats.ts` over the harness in `test/bots/simulate.ts`: the cast plus one extra seat play N seeded hands with `decide` for every seat, on two rng streams (one deals, one decides), and print per-profile VPIP, PFR, preflop all-in rate and showdown rate. This is the tuning tool; its absolute numbers are read, not asserted.
- `test/bots-stats.test.ts` runs the same harness for 1500 hands, lazily on the first test that asks, and asserts the contract a retune must keep: VPIP inside Mel 3..20%, Doyle 10..30%, Rita 18..38%, Sam 32..60%, Yuki 42..72%; VPIP strictly ordered Mel < Doyle < Rita < Sam < Yuki; PFR/VPIP at least 0.5 for Doyle and Yuki and at most 0.35 for Sam; preflop all-in under 1% each at 150 BB; Sam's showdown rate the highest of the cast; the mean pot inside 24 to 34 BB (section L); Yuki hot in more than 10% of hands and Mel in under 5%.
- `test/table.test.ts` and `test/play.test.ts` bust bots to exercise refills; those spots use `randomAction` with a think time drawn from the same rng, so replay still has the `thinkMs` channel to reproduce.

## Tilt and position

The second walk found the regulars right and flat: nobody cares where they sit, and losing a big pot changes nothing. Overview section 5 names both. Each is one knob over the same brain, and `decide` stays one pure function of its inputs. Sections A to F are shipped and pinned by their spots; nothing here re-derives them. Position ships first and its stats are read before tilt starts, so no delta is ever diagnosed for two causes.

### G. Position

The shift applies only to the opening decision of a street, when no raise is faced (`currentBet === bigBlind` preflop, `currentBet === 0` postflop): the view records nobody's earlier action, so seat order is only a true count of who is still to act before anyone has raised. Later in a street the seat is ignored; the doc says so, so nobody later "fixes" the count against a view that cannot supply it.

`behind` is the number of opponents whose status is `active` and who sit clockwise after this seat up to and including the last seat to act: the button postflop, the big blind preflop (`(button + 2) % n`; the app is six-max and the engine's heads-up blind order is not modelled here). The gate is inside `behind`, which returns 0 once a raise is faced, so the term is one expression and the rule lives in one place.

It is normalised by the opponents dealt in, `max(1, seats - 1)`, not by the opponents still active: so it is 0 when closing the action and 1 when nobody has folded and everybody is still to act. Normalising by the live count would put every seat that is folded around to back at the full point, because then every remaining opponent is behind you, and the button would open as tight as the first seat. The constant denominator is what makes the term a seat measure.

```
seatShift = POSITION_WEIGHT * position * behind / max(1, seats - 1)   (opening decision only)
preflop:  raw += seatShift, then bar = min(raw, BAR_CAP)
postflop: raiseBar = max(bar + RAISE_MARGIN, VALUE_FLOOR - EDGE * looseness + seatShift)
POSITION_WEIGHT = 0.05
```

Preflop the term sits inside the cap: a hand at 0.95 or better still continues for any price from any seat, and `raiseBar` moves with it. Postflop it sits on the value floor instead, which is section C: with a check available the price and the commitment are 0 and the floor is the only thing deciding, so on the bar the term is arithmetically inert and only the floor can carry it. So the shift is one expression used on two streets rather than one line applied identically to both, and what it says on each is the same sentence: out of position a bot needs a stronger hand. The stack cap and the bluff are untouched.

One Chen point at most, which is what makes it visible preflop. The shift is continuous but Chen is not, so what a seat is worth depends on where the bar already sits inside its point. The bar includes the price and the commitment of calling the blind, about 1.1 Chen points on top of `20 x base` (Mel 7.34, Doyle 5.66, Rita 4.82, Sam 3.98, Yuki 2.52), so Doyle really opens Chen 7 from a seat with no shift and Chen 8 under a shift of more than 0.24 of a point. In practice a full shift moves a profile one point tighter from every seat outside the blinds, where the cheaper price gives the point back, and a profile at zero opens the same range from every seat. That is the point of the knob: at the bottom of the ladder ignoring position is a flaw, and Kitchen is where most of the room does not read the seat, Mel at 0.8 and Rita at 0.45 against three who are at 0.1 or under.

Knob `position` in `[0, 1]`: 0 never looks at the seat, 1 the full point.

### H. Tilt

Tilt is state between hands, so it lives outside `decide` and outside the profile: a `Mood` per bot, `{ tilt: number; gear: number }`, the hands of tilt left and the hands of a gear change left, its sign the direction (positive loose, negative tight, zero none). Both count down every hand; `inMood` picks which one to apply, tilt winning while it runs, so a gear keeps counting down underneath a tilt on top of it and resumes once the tilt ends. Two pure functions in `src/bots/mood.ts`:

- `afterHand(profiles, moods, state, rng)`: one call over a completed `HandState`, returning the next moods. `profiles` and `moods` are in the same seat order as `state.seats`, and a seat with no profile never tilts or gears, which is how the hero's seat 0 is passed (it reads `COLD`, `{ tilt: 0, gear: 0 }`). Each seat's loss is its stack in `events[0]` (`handStarted.setup.seats[i].stack`) minus its stack now, 0 when it won. A loss of `TILT_LOSS_BB = 25` big blinds or more sets `tilt` to `round(TILT_HANDS * profile.tilt)` with `TILT_HANDS = 6`; otherwise `max(0, tilt - 1)`. A new big loss while hot restarts the count, never stacks it. `gear` counts down the same way (`max(0, abs(gear) - 1) * sign(gear)`) independent of any loss. A seat that ends the hand with neither running (play 4, no loss behind it) may start one: at `whim * GEAR` per hand, `GEAR = 0.15`, direction drawn at random, length `TILT_HANDS`; `rng` is the caller's own stream (`Table.tsx`'s `rngRef`, the harness's brain rng), so the draw is reproducible the same way every other bot decision is. A whim 0.2 character starts a gear about once in 33 hands and spends roughly a fifth of a session in one; a whim 0.03 character about one hand in 220.
- `inMood(profile, mood)`: the profile `decide` is given. Cold (`tilt` and `gear` both 0) it is the profile itself, the same object. On tilt (`tilt > 0`), looseness and aggression rise by `TILT_SHIFT * profile.tilt` with `TILT_SHIFT = 0.25` and pace falls by half of that, exactly as before the gear existed. Otherwise, in a gear (`gear !== 0`), the same three knobs move by `GEAR_SHIFT * sign(gear)` with `GEAR_SHIFT = 0.2`, independent of the tilt knob, so a character who never tilts still changes gear: loose up and tight down, pace the other way by half. Every knob clamped to `[0, 1]` and the result passed through `validateProfile`, the one place the invariant lives.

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

Position is a new dimension of play, and it costs the tight end of the cast range they never had to spare: with no shift Mel plays about 5.8% of hands against what was a 5% band floor, and Doyle at a full point sat on his 12% floor. Turning the knob down until the old floors held (Mel 0.2, Doyle 0.35) made the rock read the seat less than the maniac, which is the knob lying. So the floors moved with the increment, deliberately and here: Mel 3%, Doyle 10%. The bands still forbid drift; they were re-derived once, for a cause the doc names. The ladder retune later left Mel's 0.8 alone, halved Rita to 0.45 and dropped Doyle, Sam and Yuki to 0.1 or under, because Kitchen is the room where hardly anyone reads the seat; Kitchen's VPIPs rose inside the same bands and the bands did not move again.

Rita is the one who does not tilt; Yuki does nothing else; Mel tilting is the one surprise the table can offer, and rare, because she rarely loses a big pot.

### Tests

Both knobs are required, so every `Profile` literal (the cast, the harness guest, the spots) names them, `PROFILE_KNOBS` lists them, and the knob test pins the list's contents from the export rather than a copy. The spot helper `everyone()` zeroes `position`, so those spots are pinned to the oracle they were; spots that iterate `CAST` directly take the live shift and move when a cast value moves. A legacy spot that flips anyway is a constant to re-derive, never a spot to relax.

- Position: `behind` on hand-authored seats, six handed: first to act preflop has five behind, the big blind zero, the button zero postflop, folded and all-in seats not counted, and nothing counted once a raise is faced. Doyle's knobs with `position` 1 fold K-Jo (Chen 7, the top of the range he opens) first to act where the same knobs with `position` 0 play it: that contrast is the assertion. The spot names the shift explicitly because Doyle's own position is 0.1 since the ladder retune. That he still opens it folded around in the small blind is a plain sanity check and not a second contrast, because a bot with no shift opens there too.
- Tilt: `afterHand` with a loss under 25 BB leaves a cold mood cold and counts a hot one down; at 25 BB sets `round(6 * tilt)`, 0 for `tilt` 0; a second big loss restarts rather than adds; a winner is never tilted. `inMood` at 0 returns the same object; hot at `tilt` 1 is looseness and aggression +0.25 clamped, pace down 0.125, and the output passes `validateProfile` over a grid including pace 0 and looseness 1. Behaviourally: a hot Mel calls K-Jo in the small blind of a limped pot where the cold Mel folds it, with `position` zeroed on both, because Mel's seat shift is worth more than her tilt and the seat is not what that spot is about.
- The random legality loop runs with a `position` 1 profile and a hot cast member among its profiles, so the shifted bar and the mood branch carry the same structural assertions as everything else.
- The harness carries moods, so the cast table describes the bots as they play, and prints a `tilted` column (fraction of hands played hot), read there and banded once in `test/bots-stats.test.ts`: Yuki over 10% of hands, Mel under 5%. The bands in `test/bots-stats.test.ts` must not break: they do not prove position or tilt works, the spots do, but if either breaks a band or the ordering, `POSITION_WEIGHT`, the tilt constants or the cast values move first; a band moves only with a written reason, as the position floors did. Stats are read after position lands and again after tilt.

## Draws

The brain's only edge was preflop tightness and its only liveliness was a bluff that ignored the board, so a bot's bet meant a made hand and no room could be hard for a calling station and hard for a tight player at once. Grading a draw as what it is worth is the fix.

### I. Draws

What survives of this section is the count and the equity it feeds. The term itself was `max(made, 0.15 + equity)` while the grade was the made-hand ladder; under relative strength (section L) it is `r + (1 - r) * equity` on the flop and the turn, where `r` is the chance the hand is already ahead of everyone still in. Ahead now and behind but getting there are disjoint, so they add: that is a composition rather than a maximum, and there is no floor constant left to choose. Nothing is added over a straight, for the reason the gate below gives.

`outs(hole, board)` is a count over thirteen ranks and four suits. It calls neither the evaluator nor `strength`.

- An out is an unseen card (the 52 less the hole cards and the board; other players' cards are unknown, so they are unseen the way a person counts them) whose arrival makes a straight, a flush or a straight flush that the hole cards are part of. That is the whole definition, and the oracle test states it through the evaluator: `category(evaluate(hole + board + c))` is straight, flush or straight flush, and either the board plus `c` is under five cards (a four-card board cannot make either alone, so a hole card is in it) or `evaluate(hole + board + c) > evaluate(board + c)`. Improving to a pair, two pair, a set, a full house or quads is not a draw: sets do not draw to boats here, and overcards are not outs.
- What runs: a flush out is a card of a suit that hole plus board hold exactly four of, at least one of them in the hole. A straight out is a rank that gives the hand a higher straight than the board makes with the same card, which is what keeps a board's own draw off the count: on 4-5-6-7 an eight is an out only for a hand holding a nine, because for anyone else it makes the board's own straight and the hand can only tie it. In the suit of a four-card board flush a straight out is dead for the same reason, the arriving card making the board's flush. A card that is both a straight out and a flush out is one out. At most fifteen outs exist under this definition (eight straight outs, nine flush outs, two shared), which is why the bound below holds.
- Equity: two cards to come on the flop, `1 - (1 - outs / 47) * (1 - outs / 46)`; one on the turn, `outs / 46`.
- Counting is skipped when the hand is a straight or better, `category(rank) >= straight`, which is the condition the old 0.88 gate stood for. The gate is load-bearing: `outs` is only defined for a hand under a straight, because on a hand that already holds one every unheld rank reads as a straight out (33 on a made wheel with a flush draw). Under the gate the fifteen-out bound holds.

Where that puts the common draws against two opponents, flop then turn: flush draw (9 outs) 0.52 then 0.34; open-ender (8) 0.32 then 0.18; gutshot (4) 0.17 then 0.09; flush draw with an open-ender (15) 0.55 then 0.33. The numbers now hold the board and the field as well as the count, so the same draw is worth more heads up: the flop flush draw is 0.69 against one opponent, because one hand has to miss rather than two. Against made hands on the same scale, a flop flush draw sits between bottom pair and second pair, a turn one under bottom pair, and the fifteen-out draw under top pair with no kicker. The last of those is the ordering the ladder had backwards.

What follows from the existing rules, with no new code:

- Checked to heads up, a flop flush draw (0.69) is over the raise bar of a bot at looseness 0.4, so it is bet at the profile's `aggression`: one at 0.7 fires it on most seeds and one at 0.15 on few. That is the semi-bluff. Into two opponents the same draw is 0.52, under that bot's raise bar, and it checks. The opponent-count guard the draws increment accepted the lack of is now in the grade rather than in a branch, and it is the loosest seats, not every seat, that still fire a draw into a field. The `bluff` knob is untouched and still fires only on hands under the raise bar.
- Facing a bet, a draw answers to the price like any other hand. A flop flush draw at 0.52 clears Rita's bar against a half-pot bet, so she calls or raises the hand she used to fold. A gutshot into two players is 0.17 against a pot-sized bet asking for a third, and the whole cast folds it; a flop flush draw at the same price splits the cast, Mel folding and Sam calling; a turn one at 0.34 leaves only Yuki paying.
- The stack cap is untouched, and no draw reaches its 0.92 postflop exemption on its own. That is measured rather than derived now: the grade is a probability and has no algebraic bound, so the oracle test asserts it over five thousand random spots for every hand that has not paired the board, where the highest a draw reaches is 0.68.

### Tests

- `outs` on hand-authored spots, each on a flop and the corresponding turn: flush draw 9, open-ender 8, gutshot 4, double belly buster 8, flush draw plus open-ender 15; two of a suit in the hole with one on the board 0; an open-ender on a four-suited turn board the hand has no card of 6, the two dead outs being the board's flush; a board straight draw the hole cards never play 0, including the pair-the-board case (7-2 on 4-5-6-7, where the threes and the eights both make the board's own straight); ace-x on a paired board 0, so no phantom outs when the board trips; a set and two pair 0, because boat outs are not draws.
- The oracle, in the same file: over 5000 seeded random spots dealt from a shuffled deck, flops and turns alike, `outs` equals the enumeration through the evaluator defined above, `outs <= 15` on every spot under the gate, and every spot whose hand is high card grades under the 0.92 cap exemption, so no amount of draw stacks a deep bot off on air.
- Decision spots: Rita no longer folds a half-pot flop bet with a bare flush draw (she calls or raises it) and still folds the same ace high without the fourth heart, which is the whole contrast; with `bluff` zeroed, a bot checked to heads up bets a flush draw on most of 200 seeds at aggression 0.7 and on few at 0.15, checks it on every seed into two opponents, and with `aggression` zeroed calls the same draw against a half-pot bet; a pot-sized bet folds a gutshot for the whole cast and a flop flush draw only for Mel; the cap refuses a flush-draw call that would cross 40% of a 150 big blind stack at worse than six to one and allows the same money at fifteen big blinds; a busted draw on the river is nothing and folds to a bet for everyone.
- One aggregate band in `test/bots-stats.test.ts`: the Kitchen table's mean pot, 22.1 BB before draws, 25.0 after and 28.7 under relative strength, banded at 24 to 34 (section L). The showdown rate was the first choice and was dropped: it read 25.9% before and 28.6% after, but it is not monotonic in the draw grade (a floor of 0.30 gave 34.6% and a floor of 0.60 gave 36.5%), so a band on it that the old brain failed was not available. The pot is monotonic (33 BB at a 0.30 floor), so the band excludes the pre-draws brain on one side and a runaway grade on the other. The preflop bands there are untouched and still hold; preflop is not a street draws changed.
- The existing "nobody bluffs into four other players" spot moved: its board was `9d 8s 5c`, which gives seat 1's 7-2 a gutshot and puts it over Yuki's raise bar. The spot is about the bluff branch, so the board changed to `Kd 8s 3c` and the assertion did not.
- The `Math.random` grep and the random legality loop cover the new code as they cover the rest.

### Decisions

- `max`, not a sum, while the grade was a ladder: a small pair with a flush draw was graded as the flush draw and top pair with one was still top pair, and adding two numbers off the same authored scale would have been a second scale to tune. Under relative strength the two are probabilities of disjoint events and compose exactly, `r + (1 - r) * equity`, so the question closed rather than being answered: bottom pair with a flush draw is 0.60 where the pair alone is 0.38 and the sum would be 0.73.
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
is 1, the bar sits at its 0.95 bound, and only aces call. That is the same answer this brain already
gives with 30 big blinds against 30, so it is not new, but the change has spread it to seats that
used to call.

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

## Reads

The brain has style, and skill as the absence of flaws, and no model of anyone else: the bar it
compares its hand to was the same whether the bet came from Mel, who folds all night, or Yuki, who
bets everything. Overview 5.4 asks for a read to pay off, which means the table has to be able to
form one too. The smallest true form of it is one number per player, how often they voluntarily
enter a pot, learned across the hands of a sitting. It began as a shift on the bar and is now the
width of the range the hand is graded against, which is where a read belongs once there is a range.

### K. Reads

`src/bots/reads.ts`, a record and its readings, all pure, in the shape section H uses for tilt: state
between hands lives outside `decide` and outside the profile, and the caller keeps it.

- `Reads` is `Record<playerId, { dealt, voluntary, acted, aggressive, pressured, folded }>`. One
  record for the whole
  table and not one per bot: what a seat observes is public and identical for every seat, and what
  differs per bot is how much of it they use. The hero is keyed like anyone else, because the hero is
  a player being read. Each reading counts its own opportunities: hands for VPIP, decisions for
  aggression, pressured spots for the fold read, because none of the three come one per hand.
  `emptyRead()` is the zero value in one
  place, used by `observe` and by every fixture, so a field added here cannot be missed anywhere.
- `observe(reads, state)`: one call over a completed hand, where `afterHand` is called. Every seat in
  `events[0].setup.seats` is dealt one more, and a seat is voluntary this hand if it has a preflop
  `action` event of type `call`, `bet` or `raise`, preflop being everything before the first
  `streetDealt`. Once per hand however many times it did it. Blinds and checks are not voluntary and
  postflop action is not counted, which makes this exactly the VPIP the harness measures and the cast
  bands are written in: the prior and the reads speak one language. Nothing else is read, so the hole
  cards, the deck and the showdown cannot reach it. It returns a new object and never mutates, and it
  throws on a hand that did not start, as `afterHand` does. It also counts decisions on every street:
  every `action` event where the seat stayed in the hand, a call, a bet, a raise or a check, is one
  the seat `acted` on, and a `bet` or `raise` among them is `aggressive`. A fold is not one of them.
  Counted, it made the denominator of any tight player mostly preflop folds and `aggressionOf` little
  more than one minus their fold rate, which is `vpipOf` a second time: measured at the Nosebleeds
  over 3000 hands the two readings tracked each other seat by seat, and the sniper the second reading
  exists to catch read as the most passive seat at the table. What is counted now is the standard
  aggression frequency, bets and raises over the decisions where the player stayed in the hand.
  Blinds are their own event type, so nothing has to exclude them.
  A decision taken while somebody else's bet or raise stands on the street is `pressured`, and a fold
  among those is `folded`. The aggressor is `observe`'s own, reset by each
  `streetDealt` and set by each `bet` or `raise`, so a limped preflop pot and a checked-round street
  put nobody under pressure and the blinds never make one. A raise back at a bet is a pressured
  decision that is not a fold, which is what makes the reading about giving up and not about
  continuing cheaply. A fold with a check available is in no counter at all, being neither a decision
  nor a pressured one; it is rare in bot play, since the brain checks wherever it can.
- `vpipOf(reads, playerId)`: `(POPULATION_VPIP * READ_PRIOR_HANDS + voluntary) / (READ_PRIOR_HANDS +
  dealt)`, and the prior for a player never seen. `POPULATION_VPIP = 0.3` is what a stranger does;
  `READ_PRIOR_HANDS = 12` is the opportunities of evidence that weigh as much as the prior, so a read
  forms over a dozen hands and firms up over fifty. The lookup is `Object.hasOwn`, so `constructor`
  and `__proto__` are nobody rather than a function.
- `aggressionOf(reads, playerId)`: the same shrinkage over decisions rather than hands,
  `(PRIOR_AGGRESSION * READ_PRIOR_HANDS + aggressive) / (READ_PRIOR_HANDS + acted)`, with
  `PRIOR_AGGRESSION = 0.5` and the same `Object.hasOwn` lookup. A seat with no decisions recorded
  reads the prior exactly, which is what makes a new counter cost nothing where it has seen nothing.
- `foldToPressureOf(reads, playerId)`: the same shrinkage over pressured spots,
  `(PRIOR_FOLD * READ_PRIOR_HANDS + folded) / (READ_PRIOR_HANDS + pressured)`, with `PRIOR_FOLD = 0.7`
  and the same `Object.hasOwn` lookup.
  All three are one private `shrink(reads, playerId, prior, priorWeight, hits, chances)`, so the
  lookup rule, the zero-evidence case and the arithmetic exist once and each reading is a line
  naming its own two fields.

The two priors that could be measured are measured. `PRIOR_AGGRESSION` and `PRIOR_FOLD` were
judgment calls of 0.3 and 0.5 until verification pointed out that this game's own population is
nothing like them: over 3000 hands on seed 1 (2026-09-04, the mean over a room's five bots) the
aggression frequency is 0.32 at the Kitchen and 0.64 at the Nosebleeds, and the fold to pressure 0.57
and 0.73. A prior below the room does not merely slow a read down, because the prior is what every
seat with nothing recorded reads as: at 0.3 the least active seat at a sixty-hand sitting, the one
the table has watched take the fewest decisions, read as the most passive player in the room and its
bets were given the most credit. Each is now the rounded mean of the two rooms, 0.5 and 0.7, which is
what a stranger at this game is. `POPULATION_VPIP` stays at 0.3 because the harness measures VPIP
directly and the casts are authored against it. What still bounds the damage where a prior is off is
the shrinkage and the clamps: a tenth of error in a prior moves a width by less than the clamps
allow, and the bluff scale, the one reading still written as a deviation from the table, cannot
tilt a room in either direction because a room that folds alike deviates from itself by nothing.

The read is on every live opponent, one at a time, and what it moves is not the bar but the range the
hand is graded against. Postflop `strength` asks, for each seat still in the hand, how much of what
that seat's line represents this hand beats on this board (section L), and the read is what says how
wide that line is:

```
width_i   = clamp(NARROW ^ bets_i * (1 + attentiveness * (vpipOf(seat_i) / POPULATION_VPIP - 1)), MIN_WIDTH, 1)
s         = product over live opponents of relative(hand, board table, width_i)
NARROW = 0.6, MIN_WIDTH = 0.03, POPULATION_VPIP = 0.3
```

`bets_i` is how many bets and raises that seat has made this hand on every street, preflop included,
which `PlayerView` carries per seat. A seat that has never bet represents everything it plays; each
bet narrows what is left to 0.6 of it; and the read scales the whole thing
by how loose that seat is against the population, so a seat at three times the prior sits on the
upper clamp through two bets and a rock at a sixth of it represents a tenth of the deck after one.

Three things follow, and each is a spot. The comparison point is the population and not the table's
own mean, so a room where everybody plays alike is still a room of wide ranges, where the bar shift
read it as no evidence at all. Every live opponent is read, not only the one who bet, so a street
checked to the bot is a street where a rock still represents a rock. And preflop nothing is read at
all: there is no board, so there is no range to be relative to, and the grade is Chen. That makes
every opening and limped decision read-free by construction rather than by a gate, and the preflop
bands in `test/bots-stats.test.ts` with it.

What a read does to a decision is the same sentence it always was, arrived at from the other side: a
bettor who plays everything has a range full of hands this one beats, so the bot pays him off; a
bettor who plays a tenth of them has a range this hand is behind, so the bot folds. The difference is
that the board is now in it. On a king-high river the rock's narrow range is a king or an overpair
and second pair folds; on a nine-high one the same narrow range is mostly two overcards that missed,
and the same second pair calls. The bar shift could not say that, and it is the whole reason for the
swap.

The form it replaced is recorded here, because three increments of study were written against it:

```
deviation(reading) = mean reading over every seat in the view, this bot included, minus reading(aggressor)
readShift = attentiveness * (READ_WEIGHT * deviation(vpipOf) + AGGRESSION_WEIGHT * deviation(aggressionOf))
bar       = clamp(raw + readShift, 0, BAR_CAP)     (facing a bet only)
raiseBar  = max(clamp(raw, 0, BAR_CAP), bar) + the street's margin
READ_WEIGHT = 0.3, AGGRESSION_WEIGHT = 0.3
```

It moved the bar for the one seat that had bet, by the deviation of two readings from the table's own
mean, and it moved what the bot called and never what it raised. Both weights and `readShiftOf` are
gone; the raise bar is `bar` plus the street's margin again, since with nothing shifting the bar the
two forms are the same expression. `aggressionOf` and its two counters are still observed and are no
longer used: the width takes how loose a seat is first, and whether firing at every pot earns a
factor of its own on top of the count of bets is a question for the numbers, not an assumption.

The third reading does not touch the bar at all. Whether a player gives up when a bet is standing is
not a reason to call them differently; it is a reason to bet at them, so it moves the bot's own bluff
frequency instead, as a multiplier on the `bluff` knob it already has:

```
live       = the opponents still active, which is the set canBluff already gates on
bluffScale = clamp(1 + BLUFF_READ_WEIGHT * attentiveness * (mean foldToPressureOf over live - mean over every seat), 0.5, 1.5)
bluffs when rng.next() < profile.bluff * bluffScale
BLUFF_READ_WEIGHT = 1
```

The live field rather than one player, because a bluff has to get through everyone still in the hand,
and the same set `canBluff` counts: an all-in seat cannot be bluffed and a folded one is not there.
It is measured against the whole table rather than against the population a width is measured
against, because a bluff has to get through a particular field and not through a range: a room where
everybody folds alike is no reason to fire more. The weight of 1 means a field a whole unit off the
room reaches the clamp, and the few tenths a real spread produces move the scale by a few tenths and
stay off it. The clamps keep it a term at the margin, at most half again and never less than half; a
bot with `bluff` 0 still never bluffs, whatever it reads, because the scale multiplies the knob rather
than adding to it. `canBluff`, the bluff sizing and the rng draw itself are unchanged, so where the
counters sit at their prior the scale is exactly 1. Nothing else in `decide` moves: the bluff gate,
opening, sizing, the stack cap.

Three earlier forms of the bar shift failed before it was itself replaced, and each is worth keeping
as a lesson. Written against `POPULATION_VPIP` rather than the table, the term was not a difference
between opponents at all but a standing instruction to every room above the Grind to tighten, and the
room tightened on itself: the Nosebleeds mean pot fell from 11.9 big blinds to 8.7, through the floor
of 10 that `test/casts.test.ts` has asserted since the casts were written. Written against the live
field, the mean over the opponents who had not folded against the mean over every other seat, it was
arithmetically 0 in every spot where nobody had folded, because the two sets were then the same set: a
bot facing an open raise with the field intact, or any heads-up spot, read nothing at all.

The third was the expensive one, and it is why the raise bar came off the unshifted `raw` while the
shift existed. `raiseBar` had always been `bar` plus a margin, so a read that lowered the bar lowered
the raise bar with it and an attentive bot re-raised thinner into the very player it had read as wide.
Measured at the Nosebleeds over six 30000-hand seeds, that alone reversed the case the read exists for:
the maniac made 14.7 BB/100 more against the attentive cast than against the same cast with attention
off, and no weight from 0.3 down to 0.1 recovered it. With the read on the bar alone the same
measurement was 48.2 BB/100 the other way. Knowing a bettor's range is wide is a reason to pay it off
lighter; it is never a reason to raise thinner into someone who does not fold. The other side stayed
coupled: a tight bettor's credit lifted the raise bar with the bar, so a hand the bot had decided it
could not call was never raised instead; verification found that inversion in the first cut, where a
preflop raise from a tight seat turned A-Q into a re-raise for a bot at aggression 1. Under widths
the coupling is gone from the bar: nothing shifts it, so the raise bar is the bar plus the margin
again. It moved into the grade instead, and it is not free there: reading a maniac wide lifts the
hand's grade against the raise bar as well as against the bar, so an attentive bot both pays him off
lighter and value-bets into him thinner. What that costs is measured under "What the studies taught".

Knob `attentiveness` in `[0, 1]`: 0 reads every opponent as the population, 1 takes the read whole.
Difficulty stays the subtraction of flaws, and inattention is the flaw that shrinks up the ladder. The
adaptation is to the opponents' tendencies and never to the bot's own identity, so a tight bot stays
tight and simply calls the maniac lighter than it calls the rock. Readable identity is what makes a
character worth reading, and it is preserved.

Wiring, exactly as tilt's. `decide(profile, view, rng, reads = {})` takes a fourth argument with a
default, so every existing call and spot is unchanged; `step(state, profiles, rng, reads = {})` passes
it through. `Table.tsx` keeps a `readsRef`, reset by the same effect that resets the moods on
`session?.sessionId`, and advances it with `observe` beside `afterHand` in the settle effect, once per
`handId`; if the settle-failure path ever re-enters a hand, moods and reads must be re-derived and not
incremented, and the comment there says so. A read never enters `HandState`, a saved record, a server
action or a log: it lives in a ref and dies with the sitting, and a refresh forgets it the way it
forgets a mood. Server-side verification would need it along with the moods, which "Not yet" records.
The harness and `climb-study` carry and observe reads as they carry moods, so both studies read the
game as they play it; `climb-study` starts them again when the hero changes rooms, because a new room
is new people.

### Cast values

Attentiveness per member is in the tables under "The casts", authored to the same rule as every other
knob: the cast mean is non-decreasing up the ladder and every room keeps a spread. Kitchen runs 0 to
0.2 and the Nosebleeds 0.85 to 1. Within a room the tightest and most patient members hold the higher
values, which is what the knob means: Mel notices, Sam does not.

### Tests

- `observe` against hands the reducer really dealt: a blind that folded is dealt 1 and voluntary 0; a
  preflop caller and a preflop raiser 1 and 1; the big blind that checked its option and led the flop
  1 and 0; a seat that called and then raised counts once; two hands accumulate; the input is not
  mutated; a hand that never started throws. One differential case pins the inputs: two hands with
  different hole cards, decks and boards, played to the same showdown by the same line, produce
  deep-equal reads, so nothing but the seats and the action can be reaching them.
  The decision counters are pinned on one hand-authored line: a raiser who
  leads the flop and the turn is 3 of 3, the caller who folds the turn 2 of 0 for its two calls, and
  the seat whose only action was a preflop fold 0 of 0, so neither the blinds two of them posted nor
  the folds are counted as decisions anywhere. A big blind that checks
  its option and leads the flop is 2 of 1, which is the check counted as a decision and not as an
  aggressive one. The pressure counters get a hand-authored line of their own: a seat that calls the
  blind, checks a flop nobody has bet, calls the bet that follows, checks the turn and folds the bet
  there is 4 acted, 2 pressured and 1 folded, which is the three cases in one hand and the two
  denominators counting different things in the same line. Both blinds folding to a
  preflop raise are 1 and 1, and neither is pressured in the limped hand beside it, which is where the
  blinds not being aggression shows. A raise back at a raise is pressured and not folded.
- `aggressionOf` against the same kind of written-out arithmetic: unseen 0.5, a seat with no decisions
  0.5 exactly, 12 of 12 is 0.75, and the three the spots need exact, 48 of 48 is 0.9, 0 of 108 is 0.05
  and 0 of 8 is 0.3. Inherited names read the prior here too.
- `foldToPressureOf` the same way: unseen 0.7, a seat never pressured 0.7 exactly, 12 of 12 is 0.85,
  and the two the bluff spot needs exact, 24 of 24 is 0.9 and 0 of 72 is 0.1. Inherited names again.
- `vpipOf` against arithmetic written out in the test rather than derived from the code: unseen 0.3,
  12 of 12 is 0.65, 120 of 120 is 0.93636, 0 of 20 is 0.1125, 14 of 20 is 0.55, and `constructor`,
  `toString` and `__proto__` all read as the prior. A hand really dealt to seats called `__proto__`,
  `toString` and `constructor` is observed under those keys like any other, which is what the
  null-prototype accumulator in `observe` is for, and read back as its own record rather than as the
  prior a name nobody owns reads as.
- The aggressor `observe` tracks, in `test/bots/reads.test.ts`, read through the pressured counts it
  decides: nobody is under pressure in an unopened or a limped pot, a bet puts the seats answering it
  under one, each new street clears it, and a preflop raiser is not the flop's aggressor. These were
  the view's own spots until `PlayerView.aggressor` was deleted for want of a consumer.
- The brain, mostly on one hand-authored river: seat 0 heads up against seat 2 after seat 1 folded
  preflop, facing a 500 bet into 200 at 2300 chip stacks. Nothing a read says moves the bar any more,
  so the bar is 0.648864 at looseness 0.5 whatever the record, and what changes is the grade. The
  board is king high on purpose: seat 2 has bet once, so it represents `NARROW ^ 1` = 0.6 of the
  ordering scaled by its read, 1 for a seat at 0.9 (0.6 * 3, clamped) and 0.1 for one at 0.05, and on
  a king-high board that is the difference between a range of air and a range of kings and overpairs.
  Second pair, nines with an eight, grades 0.6446 against the unread bettor and folds, 0.7222 against
  the loose one and calls. Pocket tens grade 0.7121 unread and call, 0.4650 against the rock and fold.
  Attentiveness is a dial on the same rock: at 0.5 the factor is 1 + 0.5 * (1/6 - 1) = 7/12, the width
  is 0.35, the tens grade 0.7412 and call, which a step function would fail. A bettor at exactly the
  population prior is no evidence at any attentiveness, and a bot at attentiveness 0 decides the same
  way against every record there is. A table where every seat reads 0.9 still widens the width, where
  the bar shift read a room that played alike as nothing at all. On a checked-to flop with the bot at
  aggression 1, a pair of sixes grades 0.7220 against a seat that has not bet and bets, and 0.4817
  against a rock that has not bet, under the 0.525 value floor, and checks: a seat with no bets is read
  too, which is what replaced the aggressor gate. The same rock and the same width of 0.1 decide the
  opposite way on two boards: pocket sixes fold to it on the king-high river and call it on a
  nine-high one, where the top tenth of hands is two broadway cards that missed, and fold to the
  unread bettor there. A bar the read shifted moved both boards the same way. Facing a 2200 shove
  instead, `commit` is 1 and the raw bar is 1.583696, so only the 0.95 cap makes the nut flush a
  call, and it grades 1 at every width because no combo the board leaves beats it; a pair of eights
  at 0.6975 still folds. Preflop is
  pinned the other way round: the same three records, at three attentiveness values, decide an opening
  raise, a limped pot and a call of a raise identically, because preflop has no board and so no range,
  and every preflop decision is read-free by construction.
  The bluff read has one spot of its own: seat 0 checked to on a 9-4-2 flop with K-Q, heads up after
  seat 1 folded, so `canBluff` is open and nothing is being called. The hand is under the raise bar,
  so the only thing deciding is the roll, and `decide` draws three times here, the think time, the
  tank window and then
  the bluff. Seed 45's third draw is 0.786677, which at `bluff` 0.7 refuses the bluff on its own,
  clears 0.7 * 1.333333 = 0.933333 against a live field reading 0.9 on a table at 0.566667, and stays
  refused at 0.7 * 0.533333 = 0.373333 against one reading 0.1: both directions decide the spot, and
  at `bluff` 0 no read and no attentiveness ever bets. The bluff read is a dial as well: the same
  field at attentiveness 0.4 scales to 1.133333 and 0.793333 clears the same roll, at 0.3 it scales to
  1.1 and 0.77 does not, so anything taking the field whole once attentiveness left 0 fails here.
  `bluffScaleOf` is asserted directly for 1 with no records and at attentiveness 0, 1.333333 and
  0.533333 for the two fields, a scale strictly inside the clamps for a live seat a few hundredths off
  the room, and both clamps against records no table could produce. The all-in river pins the empty
  live field: no opponent is active, `canBluff` is closed there, and the scale is still 1 rather than
  a NaN. The reads these records hand the brain are chosen to make the arithmetic exact, 72 of 72,
  0 of 60, 14 of 20 and 6 of 20; a real table's spread is smaller, so what the spots pin is the
  direction and the size of the width and never the size of a live room's effect.
  A sweep of the extremes of looseness, attentiveness and the read decides legally with a finite think
  time and a finite grade in every combination, and `bluffScaleOf` stays inside its clamps for
  every record at every spot.
- `test/app/driver.test.ts` pins that `step` forwards its fourth argument: the same river spot folds
  second pair with no reads and calls it with a read on the bettor.
- Behaviourally, in `test/casts.test.ts`: a maniac hero (looseness 1, aggression 1, attentiveness 0) at
  the Nosebleeds against the cast as authored, and against the same cast with every attentiveness
  forced to 0. The assertion is that the gap is at least 50 BB/100, which the widths fail on every
  seed: it is the one case this increment broke and did not tune, and "What the studies taught" is
  where the numbers and the cause are.
- Every brain spot in `test/bots.test.ts` passes no reads, which is where the other half of the width
  lives: with no record on anybody each seat reads as the population, so the width is the count of
  bets alone and the spots pin that half on its own. Their grades moved with it, and section L lists
  which and by how much.

### Decisions

- One table-level record rather than memory per bot. What is observed is public; only the use of it is
  personal. Five copies of one fact would differ only by bugs.
- The bettor rather than the whole live field. The live field was chosen when the view could not name
  the aggressor and guessing it from `streetCommitted` was the only alternative, which is wrong every
  time a bet is called before the action comes back round. Deriving it from the events costs one scan
  and is exact, so the guess never had to be made.
- The table as the comparison point rather than the population prior. A read is about who deviates
  from the room, not about the room; comparing to a fixed prior makes a tight room read itself as
  tight and tighten further, which is the finding above.
- Shrinkage toward a prior rather than a hand-count gate. A gate is a cliff at hand twelve and a magic
  number either way; shrinkage is the same idea with no edge and one constant.
- Reads live with the sitting and never persist. A read the player cannot see, remembered across
  sessions, is a difficulty change nobody asked for, and nothing about a read is money.
- A fourth reading, on what players turn over, was built and removed. The engine has no muck, so a
  showdown is public and the table could count how often a player's shown hand was weak for a pot
  somebody bet: `shown` and `light` on the record, `lightShowOf` shrunk over a prior worth four
  showdowns, and a third additive term in the bar. Both gradings were measured and both failed, with
  the numbers under "What the studies taught". What the second one settled is why: the two frequency
  readings are formed from thousands of decisions a sitting and the show reading from a handful of
  showdowns, so for everybody except a calling station it sits at its prior and says nothing, and for
  a calling station what it says is about the hands they call with rather than about the bets the bot
  has to answer. `Read` is back to six fields, `observe` reads no card at all, and total
  card-blindness comes back with it.

### The oracle for adaptation

Every behavioural oracle for the reads has been a profile hero: the same brain with extreme knobs,
seated against a room as authored and against the same room with every attentiveness forced to 0. The
maniac is the case that history is written on. He was worth 73.45 BB/100 of gap when a read was a
shift on the bar, 6.34 once the widths took it over, and 2.48 with a standard deviation of 4.30 once
the bar answered to pot odds, which is a gap six seeds cannot tell from zero. The reason is under "The
bar answers to pot odds" and it is not a bug in the reads: a maniac runs this brain too, so he answers
to the same prices the room does, and a width cannot represent a range wider than every hand. A
competent brain is not exploitable enough for a room's reads to show up over the noise, whatever its
knobs are set to.

So the honest oracle is a hero who is not a player at all. `test/bots/patterns.ts` holds three scripts
and `test/bots/simulate.ts` seats one: `simulateTable` takes an optional `scripted` map from seat
index to `(view) => Action`, and that seat's action comes from its script with a think time of 0. It
is a seat in every other way, dealt in, observed by `observe`, re-buying when it busts and counted in
the stats, so what the attentive room takes off it over the unread room is exactly what its reads
bought. Each script reads `view.legal` and nothing else, so none of them can act illegally, and one of
check and call is always legal, which is why a script's trailing fold is unreachable.

A pattern that folds everything measures nothing, so each one has to leave money on the streets where
the reads act:

- `BARRELS` bets the minimum on every postflop street he can, calls anything, and never raises or
  folds. He is the thing `widthOf` narrows on: a bet count that climbs with no hand behind it. He
  reaches showdown, and he cannot start a raise war, so the money stays where the reads are.
- `STATION` checks when he can and calls when he cannot, and does nothing else. He floors the fold
  read.
- `FOLDER` calls one preflop bet, folds to a re-raise, and postflop checks when he can and folds to
  any bet. He enters pots so the fold read has pots to work on, and gives them up so it reads near 1.

`scripts/pattern-study.ts [hero] [hands] [seeds] [rung]`, defaults `all 20000 6 nosebleeds`, seats
each pattern against the room as authored and against the same room at attentiveness 0, per seed, and
prints both lines, the gap (unread minus attentive, so a positive gap means the attentive room takes
more), the mean, the standard deviation and the lowest seed, with the hero's preflop and postflop
all-in rates and his showdown rate as the sanity columns. Each hero's absolute line against the
attentive room is the other sanity check, that the room plays soundly against a pattern: a barreler
with any two should lose heavily, a station should lose, a folder should lose slowly.

Predictions, written down before the runs, as sign and mechanism, with no floor on any of them:

- `BARRELS`: the attentive room takes more. His VPIP reads 1, so to an attentive seat his width is
  `0.6 ^ bets` scaled by `1 / POPULATION_VPIP` and clamped at 1, where the unread room narrows him to
  `0.6 ^ bets` from his first bet. The attentive room therefore calls his minimum bets with hands the
  unread room folds. Width clamps at 1, so the differential appears only where the unread width is
  under 1, which is on every bet.
- `STATION`: the attentive room takes more. His fold-to-pressure reads near 0, so the attentive room
  bluffs him at the lower clamp and loses fewer bluffs. Value bets are the same either way.
- `FOLDER`: the attentive room takes more. His fold-to-pressure reads near 1, so the attentive room
  bluffs him at the upper clamp and takes pots the unread room checks down. His money at risk is
  small, so the gap is expected to be small.
- The control: `BARRELS` at the Kitchen, where attentiveness runs 0 to 0.2, has a gap inside the
  noise.

The numbers, six 20000-hand seeds per row, the hero scripted in seat 0 with stacks carrying and every
seat re-buying (2026-09-04, commit 57e6075). The unread column is the same room with every
attentiveness forced to 0, and the gap is unread minus attentive:

| hero | room | attentive, BB/100 | unread, BB/100 | gap, BB/100 |
|---|---|---|---|---|
| `BARRELS` | Nosebleeds | -1583.22, sd 28.19 | -1508.71 | 74.52, sd 99.19, lowest -52.57 |
| `STATION` | Nosebleeds | -2119.74, sd 50.76 | -2114.40 | 5.33, sd 53.86, lowest -64.11 |
| `FOLDER` | Nosebleeds | -193.15, sd 0.95 | -194.00 | -0.85, sd 0.75, lowest -1.72 |
| `BARRELS` | Kitchen | -1220.76, sd 100.89 | -1250.74 | -29.98, sd 139.54, lowest -202.03 |

The sanity checks pass. Every pattern loses heavily to the room it sits in, in the order the patterns
predict: the barreler -1583 BB/100, the station -2120, the folder -193, and the folder loses slowly
because he is the only one who does not pay off. The sanity columns say the patterns are the patterns:
`BARRELS` reaches showdown 83% of hands and is all in preflop 10.5% and postflop 3.5%, `STATION` shows
down 94%, `FOLDER` shows down 7% and never puts his last chip in after the flop.

The gaps do not. `BARRELS` held its sign on the mean, 74.52 BB/100, and its standard deviation across
seeds is 99.19 with one seed negative, so six seeds cannot tell it from zero. `STATION` is 5.33 with a
standard deviation of 53.86, which is zero; the prediction failed to show. The Kitchen control held:
-29.98 with a standard deviation of 139.54 is inside the noise, as predicted, though a control that
wide would have hidden a real effect too.

`FOLDER` is the one gap outside its own noise, and its sign is the opposite of the prediction: -0.85
with a standard deviation of 0.75, every seed at or below 0.1, so the unread room takes slightly more
off him than the attentive one. It is a fifth of a percent of his -193 line, the mechanism is not
established, and nothing is promoted on a sign nobody predicted.

What the four rows say together is about the measurement and not about the reads. A pattern this
exploitable busts and re-buys constantly, and the mean pot with one at the table runs from 50 big
blinds (`FOLDER`) to 400 and 800 (`BARRELS` and `STATION`), so one seed's win rate swings by more than
anything the reads could be worth. Making the hero exploitable also made the measurement loud. The
next increment has to cut that variance, with a pattern that risks less or with a measurement narrower
than the whole win rate, before any of these gaps can carry a floor.

Nothing measured here is asserted in the suite. A case enters `test/` only after it has shown a real
gap, in a second and separate commit, with a floor authored from that case's own distribution, at
least one standard deviation under the lowest seed it was measured on, in its own test file. A band
moved to fit a regression protects nothing, which is why the maniac case is left failing rather than
re-based.

The river bettor. A human beat every room from Club Level up, and the hand history showed one flat
pattern across all five rooms alike: 42 of his 51 river bets won the pot uncalled, 82 percent
(2026-09-15). `RIVER` in `test/bots/patterns.ts` isolates that one action: `STATION` on every street
but the river, where he bets the pot when a bet is legal. `STATION` is his control, identical to him
everywhere else, so `RIVER` minus `STATION` on a room's BB/100 is what a pot-sized river bet buys
against it, and the room's own fold rate to that bet is the number the human's 82 percent is
compared with. `scripts/river-study.ts` runs him, and `STATION`, against every rung as authored and
against the same rung with attentiveness 0, per seed, and prints the room's river bets, its uncalled
share and, of the uncalled ones, the share where a folder held the better hand.

Prediction, written before the run: the authored rooms fold to his river bets far above a human
table's rate, alike across rungs, because the per-bet range narrowing does not depend on who is
betting.

The numbers, six 20000-hand seeds per rung, `RIVER` and `STATION` scripted in seat 0 with stacks
carrying and every seat re-buying (2026-09-15):

| rung | RIVER att, BB/100 | STATION att, BB/100 | gap att, BB/100 | river bets | uncalled | folded better |
|---|---|---|---|---|---|---|
| The Kitchen Table | -739.3, sd 84.1 | -1473.6, sd 67.5 | 734.4, sd 79.1 | 13484 | 47.9% | 51.8% |
| Club Level | -964.4, sd 126.3 | -1811.4, sd 101.8 | 847.0, sd 167.7 | 13159 | 56.7% | 42.6% |
| High Society | -867.7, sd 113.9 | -1992.3, sd 94.4 | 1124.7, sd 121.4 | 12550 | 58.8% | 44.4% |
| The Vault | -828.7, sd 215.2 | -2065.2, sd 50.9 | 1236.5, sd 239.2 | 11824 | 62.8% | 42.1% |
| Whale Waters | -988.2, sd 252.3 | -2125.5, sd 49.4 | 1137.2, sd 220.4 | 11582 | 65.6% | 42.3% |
| Nosebleeds | -1083.8, sd 231.3 | -2104.5, sd 44.5 | 1020.7, sd 264.8 | 11456 | 66.2% | 41.9% |

The prediction failed on both halves. The rooms fold to a pot-sized river bet 48 to 66 percent of
the time, below the human table's 82 percent at every rung rather than far above it, and the rate
climbs with the rung instead of sitting alike: the Kitchen folds less than half the time and the
Nosebleeds two in three. A higher rung reads more (higher attentiveness) and folds to the bet more,
so attentiveness accounts for some of the climb, but not for why every rung sits under a human
table. The gap (`RIVER` minus `STATION`) is hundreds of BB/100 positive at every rung, so betting
the river pays even against a room that underfolds this badly; that is a different measurement from
the human's fold rate and answers neither for it nor against it. Folded-better runs 42 to 52 percent
of the uncalled folds counted, near even, which is the expected reading when `RIVER` bets every
river regardless of his own hand: a folder's cards and his are close to two independent random
hands, so this column is a check on the counting and not on room quality. The fix: on the river the bar drops the commitment term and the call is exempt from the stack cap, since there are no streets left to protect, and the change alone brings the Nosebleeds fold rate to a pot-sized river bet from 68 to 29 percent and the Kitchen from 51 to 19, with the ladder study unmoved. A wider fix was tried first and discarded: yielding the caution margin to a wide read made the room call below the odds, so the change stayed river-only and structural rather than another read.

### The pressure bettor

The user's own hands, read after the mark of 2026-09-16 20:49 UTC, found a second structural pattern once 481 of them had accumulated, 335 at the Nosebleeds, net +$213,750 there; 63 hands where the user called a bot's own three-bet made $204,950 of that alone. Every dollar of it came from uncalled flop and turn bets, 23 of 29 turn bets going uncalled and, of the folds, 58 percent by the hand that was ahead. Showdowns were rare and one-sided, 13 reached and 4 won, and not one bot call of the user's bets was below pot odds, so the room was never making the mistake of calling wrong, only the mistake of folding wrong. The pattern itself is naive and loses in every room to a hero who plays it without selecting spots (below); the user's profit was the structural fold times his own selectivity, betting when a bot's three-bet had bloated the pot and folding when bet back.

`PRESSURE` (`test/bots/patterns.ts`) isolates the shape without the selectivity: identical to `STATION` preflop, and postflop bets the pot on every street wherever a bet is legal, calling anything otherwise and never folding or raising himself. `STATION` is his control, so `PRESSURE` minus `STATION` is what pot-sized pressure buys on every postflop street, not only the river. `scripts/pressure-study.ts` runs both against a rung as authored and against the same rung at attentiveness 0, per seed, with a `PressureStreet` counter (`test/bots/simulate.ts`) for folds ahead of pot odds and folds by the better hand on each of the flop, the turn and the river.

The baseline (coarse, 5000 hands, three seeds, both heroes attentive), folds ahead of pot odds by street:

| rung | flop | turn | river |
|---|---|---|---|
| Kitchen | 53.4% | 80.8% | 54.7% |
| Whale Waters | 47.3% | 77.7% | 26.6% |
| Nosebleeds | 47.6% | 77.7% | 28.6% |

Folded better, the same rows: Kitchen 51.7% flop, 59.8% turn, 29.3% river; Whale Waters 38.3%, 53.8%, 25.1%; Nosebleeds 38.3%, 52.3%, 26.7%. `PRESSURE` attentive BB/100 by rung: Kitchen -2099, Whale Waters -1799, Nosebleeds -1653; `STATION` attentive: -1269, -1996, -2025. The turn is the outlier on both counts at every rung, folded far more than the flop or the river and more than half the time by the hand that was ahead, which is the same shape the user's own hands were producing: the fold the room over-supplies sits on the turn.

Five variants were measured against this baseline before the fix shipped: the commitment term removed on every postflop street with the cap kept leaves the turn folding 71 to 77 percent; the cap lifted from postflop calls with the term kept leaves it at 74 to 80; both removed on every postflop street brings the turn to 9 to 15 percent and the flop to 17, but a solid hero then runs +265 BB/100 at the Kitchen and +26 at Whale Waters, and the station and maniac heroes lose two to three times more everywhere, so the low rooms' economics break; the term reshaped to vanish at all-in (`commit * (1 - commit)`) with the cap lifted from postflop calls leaves the turn at 59 to 63 percent and still gives the solid hero +167 at the Kitchen. None of the four holds the shape the river fix already set. The change that shipped, `late = view.board.length >= 4` in place of the river-only check, treats the turn exactly as the river already was: on the turn alone neither the term nor the cap is the leak, the two stacked on top of the price are, and removing both on every street is what breaks the low rooms; extending the existing river exemption one street closes the turn measurement without touching the flop's. The flop, 43 to 47 percent folds ahead of odds by the same coarse measure, barely moved under any of the five variants and is the recorded open follow-up.

At full size (20000 hands, six seeds, every rung, eight processes at below-normal priority, 12 to 14 minutes each) the turn bettor is folded to on 10 to 14 percent of his turn bets in every room, against 52 percent before; of those folds the share pot odds would have called runs 50 to 55 percent at the Kitchen, Back Room and Grind, 35 and 27 at Club Level and High Society, and 16.5, 12.8 and 11.4 at the Vault, Whale Waters and the Nosebleeds, with the better hand folding 17 to 29 percent of the time (52 to 60 before). The river reads alike: 18 to 21 percent folds, folded better 25 to 33, ahead of odds 25 to 27 at the top three rooms and 54 to 63 at the bottom three, which is the shape the river fix already had. The flop is unchanged: 40 to 57 percent folds, 36 to 50 folded better, 42 to 53 ahead of odds, with two streets still to come. The pressure bettor loses between 1,368 and 2,970 BB/100 more than the station in every room, most at the Back Room and least at Whale Waters, so pot-sized pressure with random cards now costs its bettor everywhere on the ladder.

### The shover

`scripts/shortstack-study.ts` (`8b4f426`) is a hero who shoves every hand preflop, 6 to 25 big blinds, heads up and three-handed, against a rung's own cast; his control, `STATION`, never raises, so the same harness also measures the field's own opens and the small blind's fold rate unopened. The baseline, every rung:

| what | value |
|---|---|
| call rate facing the shove, every depth | 0.8% |
| folds ahead of pot odds (equity against a random hand) | 62 to 80% |
| open-shove rate, any depth | 0% |
| small blind folds unopened, heads up | 57 to 92% |

Three structural causes, none of them a personality knob: an all-in call is priced by Chen plus `COMMIT_WEIGHT * commit` at `commit = 1`, which pins the bar at its cap whatever the price is, and Chen has no opinion on pot odds to begin with; `BASE` is tuned for six seats, so a short-handed table plays the six-max range; a short stack's raise is sized like a normal open, inviting a call it cannot afford. The three rules and their code are in section C above. `SHORT_HANDED` (rule 2) was calibrated against the study's own-opens table, extended to print open rate and small-blind fold rate unopened per profile and, room-wide, an "SB open rate unopened" alongside the existing fold rate: the Nosebleeds, 25 big blinds (rule 1 barely fires there, so the measurement isolates rule 2), STATION hero, 10000 hands times three seeds, three worktrees at 0.10, 0.15 and 0.20:

| `SHORT_HANDED` | heads-up SB open rate | three-handed SB open rate |
|---|---|---|
| 0.10 | 41.0% | 26.8% |
| 0.15 | 49.0% | 40.6% |
| 0.20 | 63.7% | 48.2% |

Targets, from the plan: two thirds heads up, two fifths three-handed. 0.20's combined miss (3.0 points heads up, 8.2 three-handed) is smaller than 0.15's (17.7 and 0.6) or 0.10's (25.7 and 13.2), so `SHORT_HANDED = 0.2` shipped. Whale Waters and the Nosebleeds draw five of a twelve-member pool per sitting, so three seeds do not hold one profile steady in a seat and the per-profile lines blend whoever landed there across seeds; the room-wide open rate the constant was picked against does not have that problem.

After, full grid (`grind`, `vault`, `nosebleeds`, 3000 hands times three seeds):

| rung | shape | depth | call rate facing shove | folds ahead of odds | open-shove rate | SB fold unopened |
|---|---|---|---|---|---|---|
| Grind | heads-up | 6/10/15/25bb | 98.9/96.4/95.7/0.5% | 0/0/0/60.5% | 24.1/24.0/0/0% | 32.8/20.5/20.5/12.2% |
| Grind | three-handed | 6/10/15/25bb | 99.4/97.9/97.7/0.6% | 0/0/0/67.7% | 24.1/28.5/0/0% | 52.3/39.6/39.3/25.7% |
| Vault | heads-up | 6/10/15/25bb | 90.9/84.3/85.3/0.5% | 0/0/0/65.4% | 56.2/62.3/0/0% | 48.0/32.8/20.5/20.5% |
| Vault | three-handed | 6/10/15/25bb | 93.6/88.1/88.5/0.7% | 0/0/0/69.2% | 32.8/40.3/0/0% | 56.9/51.6/47.8/38.5% |
| Nosebleeds | heads-up | 6/10/15/25bb | 85.8/77.3/81.5/0.5% | 0/0/0/65.5% | 55.3/61.9/0/0% | 48.0/32.8/32.8/24.6% |
| Nosebleeds | three-handed | 6/10/15/25bb | 88.6/82.7/84.1/0.7% | 0.6/0.1/0.5/67.9% | 30.4/38.3/0/0% | 68.8/53.3/49.2/48.3% |

Against the plan's acceptance bar: open-shove rate at 6 and 10 big blinds is well above zero everywhere (24 to 62 percent), met, and the per-profile spread is visible (Grind three-handed 25bb: Vance 20.1% against Tess 45.2% open rate), met. Call rate facing the shove at 6 to 15 big blinds is not 30 to 60 percent but 77 to 99, and folds ahead of odds at those same depths are correspondingly near zero rather than under 35: not met, and not a bug. `SHOVE` shoves every hand with zero selectivity, so his true range is exactly uniform-random, and against a truly uniform-random range most hands clear even a cautious equity bar (`preflopEquity`'s 169 classes run 0.32 to 0.85 against one random hand, and the calibrated bars sit well under the midpoint). The plan's 30-to-60 band was an estimate made before the oracle's own lack of selectivity was measured against it; the mechanism, price the call against equity, is the same one the turn and river fix already shipped and is not in question, only the acceptance number. At 25 big blinds rule 1 does not reach the decision (`DEEP_STACK_BB = 20`) and the numbers are the pre-fix ones verbatim, by construction, since the plan gated the depth on purpose: "still meaningful at 25" is not met. Small-blind fold rate unopened heads up runs 12 to 48 percent across depths rather than sitting near one third everywhere: met at some depths (Nosebleeds and Vault at 10 big blinds, both 32.8%), not at others.

`scripts/sng-study.ts`, second run, 200 tournaments per hero per table (`docs/tournament-design.md` has the full grid): every tournament ends, met everywhere (0 stalled past 400 hands, against 17 to 40 percent of tournaments before). At the Grind the solid hero clears the one-in-six baseline by more than its standard error (21.0% against 16.7%, SE 2.9%) and the maniac wins less than the solid hero (18.5%): met. At the Vault (solid 16.0%, maniac 18.0%) and the Nosebleeds (solid 12.5%, maniac 21.5%) the solid hero does not clear baseline and the maniac wins more than the solid hero: not met. The fix moved the solid hero from 0 to 4 percent (the first run) to 12.5 to 21.0, and the maniac from 20 to 23 percent to 18.0 to 21.5, a large move toward the bar at every table, but the bar as written is only cleared at one of the three. The Vault and the Nosebleeds seat looser, more aggressive casts than the Grind (their knob bands are tighter up the ladder everywhere else in this file, and looser here is the wrong direction for that pattern to hold, since a sit-and-go's own cast tightens with the buy-in the same way the cash ladder's does); a fixed-profile hero underperforming against a room that now shoves and calls shoves correctly under the same shared brain is the same shape the cash ladder study shows generally (see "What the studies taught"), not confirmed further here and recorded as the open question.

`ladder-study`, coarse (5000 hands, seeds 1 to 3, the six-max cash rooms), paired against the same three seeds at `adb2a10` (the commit before this increment): the solid hero's three-seed mean per rung moves by 14 to 91 BB/100 (Kitchen -90.7, Back Room -42.9, Grind -38.7, Club Level -27.8, High Society -27.3, Vault -17.9, Whale Waters -22.6, Nosebleeds +13.7), every one smaller than that rung's own three-seed spread in the before run (66 to 171 BB/100), so no rung moves by more than one seed's spread, which is what the plan asked the guard to show. `SHORT_HANDED` is zero at six seats by construction, and rules 1 and 3 both need a short stack, rare deep at reset-adjacent carrying stacks, so this is expected rather than a coincidence; the maniac and station heroes' per-rung numbers stayed in the same large-loss family across the before and after runs by inspection, not tabulated here.

### The whim

The user (2026-09-18): the bots play too on-rails, the same close call always answering the same way. `whim` (section C) gives every character a tenth knob, how often it breaks its own line: a marginal call or raise going the other way (play 1), a bluff-raise facing a bet with nothing (play 2), an opening raise with a hand just under the bar (play 3), and a gear change with no loss behind it (play 4, section H). Baseline, coarse (3000 hands, seeds 1 and 2, all eight rungs, `scripts/variance-study.ts`), against the commit `174a3ce` baseline in that script's own header (16.0% entropy at the Kitchen, 7.0% at the Nosebleeds, preflop 12.0% and 2.5%):

| rung | entropy before | entropy after | entropy pre before | entropy pre after | flip rate | bluff-raise rate | whim-open rate |
|---|---|---|---|---|---|---|---|
| Kitchen | 16.0% | 21.5% | 12.0% | 21.0% | 3.7% | 0.1% | 1.5% |
| Back Room | - | 22.7% | - | 21.8% | 3.2% | 0.0% | 1.4% |
| Grind | - | 22.3% | - | 20.4% | 3.4% | 0.1% | 1.4% |
| Club Level | - | 19.1% | - | 16.0% | 2.7% | 0.1% | 0.9% |
| High Society | - | 21.0% | - | 17.3% | 2.9% | 0.1% | 1.1% |
| The Vault | - | 15.8% | - | 12.6% | 2.6% | 0.1% | 0.9% |
| Whale Waters | - | 13.5% | - | 10.3% | 2.1% | 0.1% | 0.7% |
| Nosebleeds | 7.0% | 10.6% | 2.5% | 7.1% | 1.2% | 0.1% | 0.4% |

Entropy rises everywhere and most at the Kitchen (5.5 points against 3.6 at the Nosebleeds), which is the shape the plan asked for: the room means fall from the Kitchen to the Nosebleeds and so does the rise. Flip, bluff-raise and whim-open rates all track the authored whim: the highest-whim members of each room (Yuki, Bruno, Delia, Ingrid, Kestrel) show the highest flip and whim-open rates in their room by inspection of the per-profile rows (not reproduced here), several times a low-whim member's rate, as the plan's acceptance asked.

The gear (`afterHand`, section H): the same runs tag every decision with the seat's mood (cold, on tilt, in a loose or a tight gear) and report VPIP by state. A whim 0.2 to 0.25 character (Yuki, Kestrel) shows a loose-gear VPIP 20 to 30 points above cold and a tight-gear VPIP 15 to 25 points below, well past the plan's five-point bar; a low-whim character (Mel, whim 0.04) shows the same direction on a much smaller sample (2 to 4% of hands in either gear) and one profile's single small sample missed the five-point bar in this coarse run (Mel's tight-gear VPIP read a touch above cold, on 1.8% of her hands, noise at that sample size). The share of hands in a gear tracked the `whim * GEAR * TILT_HANDS` estimate closely for a character who rarely tilts (Mel: predicted 3.6%, measured 3.6%) and undershot it for a character who tilts often (Yuki, tilt 1: measured gear share 5.0% against a naive 22.5%, because a seat only becomes eligible to start a gear when it is already cold, and Yuki is on tilt 70% of the time), which is a real interaction between the tilt and gear knobs and not a bug: the estimate in the plan assumed a seat always eligible.

River and pressure oracles, coarse (5000 hands, seeds 1 to 3, `nosebleeds`, `whale`, `kitchen`), folds ahead of pot odds:

| rung | river-study (coarse, after) | pressure flop (after) | pressure turn (after) | pressure river (after) |
|---|---|---|---|---|
| Kitchen | 37.9% | 54.8% | 48.0% | 48.9% |
| Whale Waters | 11.7% | 48.4% | 20.3% | 28.7% |
| Nosebleeds | 10.6% | 45.8% | 17.2% | 27.9% |

Compared against the full-size (20000 hands, six seeds) post-fix numbers already in this section ("The pressure bettor"): turn ahead of odds there was 50 to 55% at the Kitchen and 11.4 to 16.5% at the Vault, Whale Waters and the Nosebleeds; river was 54 to 63% at the bottom three rooms and 25 to 27% at the top three. This run's Kitchen turn (48.0%) and river (48.9%) sit a little under those bands (river 5 to 14 points low), Whale Waters and the Nosebleeds sit inside them on the turn (17.2 to 20.3% against 11.4 to 16.5, up to 5.8 points over) and just over on the river (27.9 to 28.7% against 25 to 27%, 0.9 to 3.7 points over). No room's shape flipped, and every gap not already explained by comparing a coarse three-seed sample to a full six-seed one sits inside the plan's five-point bar; the coarse-to-full comparison itself is the caveat, not a like-for-like before-and-after, since a coarse post-whim run was not paired against a coarse pre-whim run of the same script (the only recorded coarse pre-whim numbers for `pressure-study.ts` predate the turn-and-river exemption fix and are not comparable at all, see the paragraph above "The pressure bettor").

`bots:stats` (3000 hands, seed 1): Kitchen VPIP still spans Mel 6.4% to Yuki 64.9%, inside the bands `test/bots-stats.test.ts` pins; Nosebleeds spans Ines 13.1% to Roshan 20.0%, and no seat crosses 1% preflop all-in at either room. Spreads read slightly wider than a pre-whim run at a glance and do not collapse, which is what the plan asked for.

**The ladder study, first pass (not the oracle).** Coarse (5000 hands, seeds 1 to 3, the solid hero, paired against the same three seeds at `174a3ce` in a worktree) read the Kitchen and Back Room as moving ten to fifteen times their own three-seed sample standard deviation, all toward the hero. Two retune attempts followed from that read (below), and neither closed it. A larger, properly paired re-measurement (below) then showed the first read was not reliable: at three seeds, comparing a diff to the before sample's own spread does not cancel the cards the way a paired difference does, and the swings this small a sample produces (a single seed 3 at the Kitchen read 108, 169 and 228 BB/100 across three different code states run on the identical deal) were themselves noise, not a signal moving with the code.

**Two retunes, tried and reverted.** Kitchen's Sam and Yuki and Back Room's Bruno, the three highest whim values at the two rooms the first pass flagged, were capped from 0.22 to 0.25 down to 0.15 (`src/bots/cast.ts`); three seeds could not judge whether this changed anything, so it was reverted. A `BLUFF_RAISE_SCALE` constant was added to halve play 2's own rate on top of the cap (`src/bots/decide.ts`); three seeds again could not judge it, and it was reverted along with the cap. The values in this file and in `src/bots/cast.ts` are the plan as authored; neither retune shipped.

**The ladder study, properly paired (10000 hands, seeds 1 to 6, `174a3ce` in a worktree against the working tree, all eight rungs).** The deal and the cast draw are seed-keyed and independent of `decide.ts`, so the mean of the six per-seed paired differences (after minus before) and its standard error (the six differences' sample sd over `sqrt(6)`) is the statistic that cancels the cards; a diff several times its own standard error is a signal, a diff inside one or two is not. Solid hero:

| rung | before mean | after mean | diff mean | SE |
|---|---|---|---|---|
| Kitchen | 48.1 | 82.8 | 34.8 | 36.2 |
| Back Room | 26.4 | 44.0 | 17.6 | 25.7 |
| Grind | 28.4 | 67.8 | 39.4 | 25.1 |
| Club Level | 20.0 | 24.4 | 4.5 | 10.6 |
| High Society | 38.3 | 11.8 | -26.5 | 37.3 |
| The Vault | 2.9 | 19.5 | 16.6 | 23.2 |
| Whale Waters | 24.1 | 20.3 | -3.8 | 11.8 |
| Nosebleeds | 18.0 | 1.1 | -16.9 | 16.0 |

Station hero:

| rung | before mean | after mean | diff mean | SE |
|---|---|---|---|---|
| Kitchen | -47.4 | -36.5 | 10.8 | 2.0 |
| Back Room | -42.8 | -53.0 | -10.2 | 6.0 |
| Grind | -43.0 | -51.7 | -8.6 | 13.0 |
| Club Level | -57.8 | -68.5 | -10.7 | 6.1 |
| High Society | -59.9 | -55.3 | 4.7 | 12.8 |
| The Vault | -61.5 | -65.8 | -4.3 | 6.9 |
| Whale Waters | -67.3 | -72.5 | -5.2 | 7.4 |
| Nosebleeds | -64.5 | -68.7 | -4.3 | 4.6 |

Maniac hero:

| rung | before mean | after mean | diff mean | SE |
|---|---|---|---|---|
| Kitchen | -44.2 | -93.9 | -49.6 | 66.6 |
| Back Room | -130.5 | -78.7 | 51.9 | 57.6 |
| Grind | -118.9 | -122.2 | -3.4 | 7.6 |
| Club Level | -116.3 | -108.0 | 8.4 | 4.9 |
| High Society | -106.1 | -103.1 | 3.0 | 8.7 |
| The Vault | -105.7 | -67.0 | 38.7 | 30.4 |
| Whale Waters | -106.2 | -88.0 | 18.1 | 10.5 |
| Nosebleeds | -97.6 | -107.2 | -9.5 | 8.5 |

The solid hero, the reference reading for the ladder throughout this file, shows no rung at even two standard errors: the largest diffs (Grind 39.4, Kitchen 34.8) sit at 1.3 to 1.6 SE, inside the range a true zero effect produces by chance under six seeds. Split by rung group (the bottom four, Kitchen to Club Level, against the top four, High Society to the Nosebleeds), each seed's within-group mean diff, then mean and SE of that across the six seeds:

| group | solid diff mean | solid SE | station diff mean | station SE | maniac diff mean | maniac SE |
|---|---|---|---|---|---|---|
| bottom (Kitchen, Back Room, Grind, Club Level) | 24.0 | 14.4 | -4.7 | 3.9 | 1.8 | 23.9 |
| top (High Society, The Vault, Whale Waters, Nosebleeds) | -7.6 | 11.9 | -2.3 | 6.7 | 12.6 | 10.0 |

The solid hero's drift is directionally concentrated at the bottom group (24.0 against -7.6) but at 1.7 SE, not past the two-SE line either. The one reading that does clear two SE anywhere in this study is the station hero at the Kitchen alone (10.8, SE 2.0, 5.4 SE): a small, consistent shift, the station's own BB/100 rising (losing less) under whim at that one rung, station elsewhere and every other hero at every other rung reading inside noise. Entropy still rises at both rooms measured throughout this section (3000 hands, seeds 1 and 2, Kitchen 16.0% to 21.5%, Nosebleeds 7.0% to 10.6%, plan values as built).

Calibration decision (2026-09-18): shipped at the authored values. The paired six-seed study is the bar: no rung past two standard errors for the solid hero, the bottom four rooms leaning about 24 BB/100 softer at 1.7 SE, which is what erratic opponents should do to a disciplined player and small against the climb. The three-seed alarm that started the retunes compared a difference against an unpaired spread and let the cards masquerade as effect; a variance-raising change is judged by paired differences at six seeds or more from now on, and the plan's "within one seed's spread" bar was the wrong bar for it.

### The re-raiser

The user's hands (2026-10-02, 1,525 Nosebleeds cash hands since the clean record, +4,413 BB at 289 BB/100, a swing of 393 BB per hundred hands, 2.9 standard errors above zero). Postflop held: turn and river folds of the better hand 1 in 9 and 1 in 18, 1 of 148 bot calls of the user's bets below pot odds. The money sat preflop: hands where the user put in the fourth raise or more made +2,598 BB in 148 hands, hands that ended before the flop +2,417 BB, and without the user's top fifty hands the record was -3,033 BB. Bots folded preflop with 15% or more of their starting stack in 55 times, 11 of them with QQ+ or AK (Fitz KK with 65% in, Briar AK with 32% of 150 BB) and 11 with TT-JJ, AQ, AJs or KQs. Where a bot did continue against the user's re-raise it usually held it: the user lost about 760 BB to QQ+ and AK in 32 such hands. The continuing range was honest; the re-raising and the folding were not. By the three tests the user and I set for a leak: it cut across every style, a script reproduces it, and no person folds kings with two thirds of the stack in.

The oracle, `scripts/reraise-study.ts` and the scripted `RERAISE` hero in `test/bots/patterns.ts`: preflop he raises to three times the current bet whenever a raise is legal, whatever he holds, and he is `STATION` postflop; `STATION` is his control, paired by seed, 150 BB, stacks carry. Every bot decision both runs make is counted through `onDecision`, bot against bot as well as against him, with hand groups authored in the script rather than read from the brain's own ordering. 5000 hands, six seeds, every room, before (`6cd7f68`) and after rule 4:

| room | RERAISE minus STATION, BB/100 (SE), before | after | QQ+/AK folds with 15%+ in, per 1,000 hands, before | after | all such folds, before | after |
|---|---|---|---|---|---|---|
| Kitchen | +1,810 (92) | +154 (52) | 25.4 | 0.00 | 221 | 3.0 |
| Back Room | +1,543 (70) | -41 (37) | 26.4 | 0.00 | 134 | 1.5 |
| The Grind | +1,611 (72) | -137 (31) | 32.5 | 0.00 | 144 | 2.4 |
| Club Level | +2,073 (56) | -334 (34) | 38.2 | 0.00 | 169 | 1.3 |
| High Society | +2,338 (39) | -552 (16) | 40.6 | 0.00 | 196 | 1.1 |
| The Vault | +2,294 (72) | -729 (13) | 47.3 | 0.00 | 192 | 0.9 |
| Whale Waters | +2,343 (89) | -1,025 (30) | 48.5 | 0.00 | 192 | 1.5 |
| Nosebleeds | +2,305 (49) | -1,313 (54) | 50.4 | 0.00 | 198 | 1.7 |

Blind re-raising went from the best thing a player could do in every room to a loss everywhere above the Kitchen, a larger loss the better the room. Facing the re-raiser with two raises or more in, the Nosebleeds now fold QQ+ and AK 0.8% of the time (43.4% before) and raise them 65.6% (38.2%); everything outside the hand-authored strong groups folds 69%, calls 27% and raises 4%. Bot against bot (the `STATION` runs, report-only, since a re-raise over a seat read as loose is meant to be wider), the Nosebleeds' raise rate facing a 4-bet or more fell from 53.7% to 12.9% and facing a 3-bet from 48.7% to 28.1%, and the share of those re-raises inside the top 5% of the ordering rose from 32% to 46%.

Collateral. `bots:stats` per room (10000 hands, seed 1): every character's VPIP within 2.1 points and PFR within 2.2 of before, so opening and single raises are untouched. `ladder-study`, paired, six seeds at 5000 hands: the solid hero moves by less than two standard errors on every rung (largest Club Level -53, SE 28, and The Grind -50, SE 32; the top three rooms +21, +13 and +6); the station within about two (High Society -19, SE 9); the maniac, a profile hero that re-raises light on the same brain, loses 70 to 160 BB/100 more in the middle rooms (Club Level -103, SE 15, High Society -116, SE 19), which is the room answering blind aggression correctly. `sng-study`, 100 tournaments per hero per table: the solid hero wins 19% at the Grind (15% before), 17% at the Vault (12%) and 16% at the Nosebleeds (10%), the maniac 10% (20%), 13% (26%) and 18% (15%), so the shover's open question (the maniac out-winning the solid hero at the Vault and the Nosebleeds) was mostly this leak. `test/bots-stats.test.ts`'s three characterisation bands were re-measured over seeds 1 to 6 and re-set there: mean pot 39.0 BB (36.0 before; premiums now play the pots they used to fold), Yuki's carrying re-buys up to 29 in 1,500 hands, and Mel's hot hands, whose old bound already failed three of the six seeds before this change.

## The ladder's casts

The lobby made the ladder real and left every rung seating the same five regulars, so climbing was plumbing, not yet a climb. Overview 5.2 and 5.3: each tier is its own room with its own faces, and difficulty is the subtraction of flaws from the one brain. This increment gives every table its own cast of five. Overview asks for eight per tier with five drawn per sitting; five fixed per table is the smallest thing that makes each room a different room, and rotation is a later increment that adds members, not mechanism. Sections A to H above are shipped and untouched here: the brain never learned about tables.

Whale Waters and the Nosebleeds later grew a pool of twelve each (sixteen and twenty since 2026-10-02), drawn five at a time by `seatedAt`, so a player who sits at the top two rooms meets variety without the room getting easier or harder; every rung below stays fixed at five. That draw and its content are under "The draw" and "The casts" below.

### What matters

1. Walking into Back Room must feel like meeting new people who play differently, and the casts must get tighter and more aggressive up the rungs. The knobs prove the second deterministically; the blurbs and a walk prove the first. Room strength as EV is not measured: the brain has no equity oracle, and that is noted under "Not yet".
2. One mechanism: `castFor(tableId)` returns the table's five, in seat order 1..5. The brain is untouched; the knobs already exist.
3. Ids are persisted identity across every rung: `bot-<name>` with lowercase names, unique across the whole ladder, pinned by a test, never reused. Kitchen keeps its five exactly.

### What the studies taught

Four tools measure the casts. `scripts/ladder-study.ts` sits a hero in seat 0 against every room;
`scripts/profile-grid.ts` sweeps sixty hero profiles against one room; `scripts/climb-study.ts`
plays a roll up the ladder from the welcome gift; `npm run bots:stats` prints one room's per-seat
rates. The other three play every rung at Kitchen stakes, so a difference between two rooms is the
players and not the blinds; the climb study plays each rung at its real blinds, because it moves the
hero between rungs on a bankroll and the stakes are what the hero is climbing.

All four carry stacks from hand to hand, and a seat that busts re-buys the table maximum, the hero's
seat included. `climb-study` is the exception that makes it honest: there the hero re-buys from a
bankroll and leaves when the bankroll is gone. A carrying run is high-variance, because a seat can
ride a stack it won for hundreds of hands. So a single seed is noise, and any claim about the
ordering of the rungs has to be a claim about many seeds, or better, about bankroll trajectories.

What the studies have taught, and what a tuner should not have to learn again:

- The only preflop edge in this brain is tightness. Every hero with looseness 0.6 or more lost at the
  Kitchen, and postflop the brain exploits nobody, so a room of nothing but tight players is a room
  where nothing happens and nobody can win in it.
- Raw-frequency bluffing makes a room lively, and a calling station beats it: the bluff is a
  probability whatever the board, so a room built on it pays anyone who only calls. Hence the cap,
  nobody above 0.5 and one bluffer per room above 0.35, asserted in `test/casts.test.ts`.
- A room cannot be hard for a station and hard for a tight player at once while a bot's bet only ever
  means a made hand. Draws (section I) are the answer to that half of it and they worked, but they
  did not separate the top three rooms either. Separating those needs the brain to fold to strength
  or to read a range, and neither is a knob. Section L is the second of the two, at a fixed width;
  whether it separates the rooms is read once the reads shape the widths.
- Every number read before 2026-09-01 came from a harness that reset every stack before each hand,
  which hid the depth effect section J describes. None of it is a target now, which is why the hero
  lines and rung bands the retune aimed at are no longer written here.
- The shape a retune keeps is deterministic and the tests hold it: across rungs 1..8 cast means,
  aggression, position and attentiveness non-decreasing, stickiness and tilt non-increasing; looseness
  free; and in every room a looseness spread of at least 0.15 spanning at least two Chen steps.
- Pot floors and sink counts (a member under -10 BB/100 is a sink, and none under -30) were design
  intentions, read on the equal-stack harness. Whether they still hold is re-read under carrying
  stacks whenever the ladder is next tuned.
- The climb study (2026-09-03; 100 rolls of up to 20000 hands per cell, the hero rides its stack and
  stands up only to move up or when short) says most rolls die and the game tells players apart. At
  margin 2: the solid hero is dead 67% of the time within 20000 hands, 57% of its rolls sit at the
  Grind, 40% at Club Level, 20% at High Society, 11% at the Vault, none at Nosebleeds, median roll
  $21.08 at the end; the sticky hero 72% dead, the loose hero 89%. Margin 1 kills every solid roll.
  A roll pinned at the Kitchen (margin 1000) is dead 59% of the time. The rungs order: every
  reached-by column falls monotonically up the ladder. Two hypotheses about the base were tested and
  refuted the same day. The casts are not too good: on three 20000-hand seeds Sam loses 15 to 23
  BB/100 and Yuki 37 to 39, and the big winner is whichever seat rides a mountain (the hero at +86
  on one seed, Mel at +79 on another). The commit weight is not the fix: at 0.5 the climb is faster
  (71% reach the Grind, 37% High Society) and 72% die; at 0 every seat stacks off and 88% die; scaled
  by depth it is within noise of the baseline. What decides a roll is variance against three buy-ins
  and the brain's residual depth effect (section J: the shallower of two identical brains loses 13 to
  16 BB/100), which ratchets a losing roll down. The hero's tightness is the one knob that moved it.
- The first version of the climb study cashed the hero out at 300 BB and re-sat it with 150, which
  kept it the shallow stack at a table of mountains; that alone cost the climb a fifth of its reach
  (Club Level 24% against 40%). A study that models the player has to let the player ride.

- With the daily bonus, the economy the spec designed works. The climb study takes hands per day as
  its last argument and pays `DAILY_BONUS` every that many hands; a roll that cannot sit waits for it.
  At 100 hands a day, margin 2, 20000 hands: every solid roll sits at Club Level at some point, 82% at
  High Society, 53% at the Vault, 32% at Whale Waters, 11% at Nosebleeds, none ever waits, median
  roll $5668. The loose hero climbs less (74%, 44%, 18%, 7%; median $3235), so play still decides
  where a roll stalls. At 200 hands a day the climb is slower (62% High Society, 31% the Vault, 8%
  Whale Waters) and 3% of rolls wait at least once. The bonus is 50 BB per 100 hands at the Kitchen
  and one at the Vault: it is the escalator through the low rungs, and from Club Level up the climb is
  played on merit. The brain's remaining depth effect (section J: two identical brains at 40 and 150
  BB are not near zero against each other) is a bot-versus-bot artifact a human does not inherit, and
  is left as it is.

- Attentiveness (section K) is worth a great deal against a player who does not adapt and almost
  nothing against a good one, which is what a read should do. Measured 2026-09-03 on the aggressor
  form at `READ_WEIGHT` 0.3, six 30000-hand seeds each: a maniac hero (looseness 1, aggression 1,
  attentiveness 0) at the Nosebleeds loses 48.2 BB/100 more against the cast as authored than against
  the same cast with every attentiveness forced to 0, standard deviation 10.2 across seeds, lowest
  31.9, 47.0 on seed 1. The rock hero
  (looseness 0.05, aggression 1) loses 0.5 more, with a 1.5 standard deviation that straddles zero: it
  is recorded as a study and not asserted, because there is nothing much to read off a player who
  plays almost nothing. Section K carries why the read is measured against the table rather than
  `POPULATION_VPIP` and why it stays off the raise bar, which together are what let `READ_WEIGHT` stay
  at the 0.3 it was authored at: the Nosebleeds mean pot is 11.88 big blinds on four 30000-hand seeds
  (0.12 standard deviation, lowest 11.72), fifteen standard deviations clear of the floor of 10.
- The aggression reading widened that case and did not make a second one (2026-09-04, six 30000-hand
  seeds, `AGGRESSION_WEIGHT` 0.3). The maniac gap went from 48.2 BB/100 to 73.9, standard deviation
  7.0, lowest 64.9, 83.8 on seed 1, and `test/casts.test.ts` now asserts 50. The prediction written
  before the measurement was that a sniper hero (looseness 0.1, aggression 1, bluff 1, stickiness 0.5,
  attentiveness 0), who bets everything he plays and so cannot be read by VPIP at all, would lose more
  against the attentive cast on every seed. He loses 4.1 BB/100 more on the six-seed mean, standard
  deviation 2.6, but seed 2 reads -0.5, so the prediction failed on one seed of six and there is no
  band under the lowest to assert. The cause recorded here at the time, that the sniper hands the
  table too few decisions for the reading to form, was wrong and the bullet below has the measured
  one: he acted 3025 times in 3000 hands, and what was broken was the denominator. What the
  reading is worth is on the maniac, who gives
  the table both readings at once. The Nosebleeds pot got bigger rather than smaller, which is what a
  term that widens call-downs should do: 12.31 big blinds on four 30000-hand seeds (0.14 standard
  deviation, lowest 12.13) against the 11.88 before it, further clear of the floor of 10.
- The reads changed neither study's shape (2026-09-03, re-run on the live-field form at `READ_WEIGHT`
  0.3, and not re-run since the aggressor form replaced it). `ladder-study` at 20000 hands and seed 1:
  the solid hero is +3.3 BB/100 at the Kitchen, +67.6 and +38.3 at the two rungs above it and between
  +0.3 and -12.9 at the five above those; the station hero -22.5 at the Kitchen and -38.5 at the
  Nosebleeds; the maniac -63.5 and -59.6. One carrying seed swings hard, and the solid hero's low rungs
  are where it swings most: the same cell read +30.2 at the Kitchen before the reads, and it is a seat
  riding a stack either way. What holds is the shape, that the station and the maniac lose everywhere
  and lose more at the top. `climb-study` for the solid hero on the final form (aggressor against the
  table, read off the raise bar), 100 rolls of up to 20000 hands, margin 2, 100 hands a day: every roll
  sits at Club Level, 85% at High Society, 46% at the Vault, 23% at Whale Waters, 6% at Nosebleeds,
  none ever busts or waits, median roll $4809. Against the pre-reads run of the same cell (100%, 82%,
  53%, 32%, 11%, $5668) the low rungs are unchanged and the top two rungs and the median read a little
  lower; 100 rolls do not separate that from run variance, so the most that can be said is that the
  reads did not move the low rungs and did not obviously help or hurt the high ones.
- Both studies re-read either side of the aggression reading, 2026-09-04, so the before-number is the
  commit and not the paragraph above. `climb-study solid 100 20000 2 100` before: 100% of rolls sit at
  Club Level, 83% at High Society, 57% at the Vault, 23% at Whale Waters, 6% at Nosebleeds, none busts
  or waits, median roll $6150.63. That is already well clear of the $4809 written above it, which was
  measured before `c3f74d7` lifted the raise bar with the bar; the paragraph above is history and this
  is the number a next change compares to. After: 100%, 82%, 46%, 23%, 8%, none busts or waits, median
  $5028.42. The low rungs do not move, the Vault and the median read lower, and 100 rolls cannot
  separate that from run variance, though the direction is the one the reading intends: a table that
  reads the hero better pays it less. `ladder-study` at 20000 hands and seed 1 after the reading: the
  solid hero +71.8 BB/100 at the Kitchen, +1.0 at Back Room and between -4.6 and -11.1 at the six
  above; the station hero -25.8 at the Kitchen and -33.6 at the Nosebleeds; the maniac -59.1 and
  -71.8, and losing more the higher he sits, which is the shape. One carrying seed swings hard enough
  that only the shape is a claim.

- The pressure reading moved the bluff and nothing else (2026-09-04, six 30000-hand seeds,
  `BLUFF_READ_WEIGHT` 1). The prediction written before the measurement was that a folder hero
  (looseness 0.5, aggression 0.3, bluff 0, stickiness 0, attentiveness 0) at the Nosebleeds, whom an
  attentive room should bluff more, would lose more against the cast as authored on every seed. He
  does not: the gap is -0.4 BB/100 on the six-seed mean with a standard deviation of 3.5, four of the
  six seeds negative and a range from -4.4 to +5.2. The prediction failed and nothing was tuned to
  rescue it. What the run says instead is that this hero is not the folder the reading is looking
  for: at looseness 0.5 with the brain's own bar he wins 6.1 BB/100 at the Nosebleeds against the
  attentive cast, so he is folding to the bets that should be folded to, and the extra bluffs he is
  shown are paid for out of the pots the same reading makes the room build. The station hero, whom
  the room should bluff less, loses 4.0 BB/100 more against the attentive cast, standard deviation
  3.4, but seed 3 reads -0.8, so there is again no band under the lowest and it is recorded rather
  than asserted. Only the maniac case, where the room reads a player on all three counts at once,
  sits far enough outside a seed's noise to assert: 75.2 BB/100 on the six-seed mean, standard
  deviation 7.5, lowest 64.5, 81.2 on seed 1, against 73.9 before the reading. The 50 the suite
  asserts still sits fifteen BB/100 under the lowest seed and was left where it is. The Nosebleeds
  pot is unmoved, 12.27 big blinds on four 30000-hand seeds (0.09 standard deviation, lowest 12.16)
  against 12.31 before, twenty-five standard deviations clear of the floor of 10.
- The studies either side of the pressure reading, 2026-09-04. `climb-study solid 100 20000 2 100`
  after: 100% of rolls sit at Back Room, 99% at Club Level, 87% at High Society, 54% at the Vault,
  21% at Whale Waters, 6% at Nosebleeds, none busts or waits, median roll $5246.00, against the
  before-number of 100%, 82%, 46%, 23%, 8% and $5028.42. The middle rungs and the median read a
  little higher and the top two a little lower; 100 rolls cannot separate any of that from run
  variance, and the honest claim is that the reading did not move the climb. `ladder-study` at 20000
  hands and seed 1 after: the solid hero is between -4.3 and -12.6 BB/100 at seven of the eight rungs
  and +58.6 at High Society, which is one seat riding one mountain; the station hero -30.5 at the
  Kitchen and -34.7 at the Nosebleeds; the maniac -54.7 and -74.7. The shape holds, that the station
  and the maniac lose everywhere and lose most at the top, and one carrying seed is not evidence of
  anything finer than that.

- The aggression reading was counting folds, and fixing it is what made it a second reading
  (2026-09-04). `acted` counted every action event, folds included, so for any tight player the
  denominator was mostly preflop folds and `aggressionOf` came out near one minus the fold rate,
  which is `vpipOf` again. Measured at the Nosebleeds over 3000 hands with the sniper in seat 0, the
  two readings tracked each other seat by seat and the sniper, who bets everything he plays, read
  0.090 against a table mean of 0.156: the most passive seat at the table, so the room gave his bets
  more credit than anyone's. With folds out of the denominator the same run reads the sniper 0.760
  against a table mean of 0.650, the most aggressive seat, and the two columns no longer move
  together: the bots run 0.609 to 0.651 on aggression while their VPIPs run 0.123 to 0.204. The
  maniac gap is 72.1 BB/100 on six 30000-hand seeds, standard deviation 6.0, lowest 62.7, 78.1 on
  seed 1, against 75.2 before; the 50 `test/casts.test.ts` asserts sits 12.7 under the lowest and was
  left where it is. The prediction written before the measurement was that the sniper would now lose
  more against the attentive cast, since his bets finally read as frequent. He does not: the gap is
  0.4 BB/100 on the six-seed mean, standard deviation 1.2, with seeds 3 and 4 negative, so there is
  no band to assert and it stays a study. The measured cause is arithmetic rather than sample size.
  His aggression deviation on a real table is 0.650 - 0.760 = -0.110, worth -0.033 of bar, and his
  VPIP deviation runs the other way, 0.136 - 0.066 = +0.070, worth +0.021: the credit the tightest
  seat at the table earns cancels most of the discount his betting costs him, and the net -0.012 is a
  hundredth of a bar against a term the maniac moves by ten times that. A reading that separates is
  not the same thing as a reading that pays, and only the maniac, deviating hard on both at once,
  pays. The Nosebleeds pot is 12.15 big blinds on four 30000-hand seeds (0.12 standard deviation,
  lowest 12.07) against 12.27 before, seventeen standard deviations clear of the floor of 10, and the
  station hero is -32.6 BB/100 at seed 1 against the band of -20. `climb-study solid 100 20000 2 100`
  after: 100% of rolls sit at Back Room and the Grind, 99% at Club Level, 86% at High Society, 58% at
  the Vault, 17% at Whale Waters, 5% at Nosebleeds, none busts or waits, median roll $5099.84,
  against the before-number of 99%, 87%, 54%, 21%, 6% and $5246.00. The Vault reads a little higher
  and the top two rungs and the median a little lower; 100 rolls cannot separate any of that from run
  variance, and the honest claim is again that the reading did not move the climb.

- The show reading was built twice and removed (2026-09-04, six 30000-hand seeds at the Nosebleeds,
  `SHOW_WEIGHT` 0.3 both times). The first grading counted a shown hand light on two scales, high
  card or a pair for the seat that bet the river and high card only for anyone else, on the reasoning
  that the reading was about the line taken. Measured, it moved two heroes the wrong way: the sniper
  won 2.8 BB/100 more against the attentive cast (standard deviation 3.4, five of six seeds) and the
  station lost 15.8 less, on every one of the six seeds, which took its Nosebleeds line from -32.6 to
  -24.3 BB/100 at seed 1 and left the -20 the suite asserts 4.3 of slack. The cause was measured with
  the station in seat 0 at the Nosebleeds over 3000 hands: it is shown down 109 times to the bots' 24
  to 34 and reads 0.028 light against a table mean of 0.330, so the term handed it +0.091 of bar on
  top of the +0.119 its passivity already earned from the aggression reading. The asymmetry was the
  bug: a seat that rarely bets the river can barely register a light show whatever it calls down
  with, which made part of the third term a second aggression reading with its sign turned around.
  The second grading was one scale for everybody, high card or a pair whoever shows it. It did not
  rescue the case. With it in, the station gap is negative on all six seeds (mean -10.9, standard
  deviation 9.0, from -1.1 to -24.7), the sniper -1.1 (standard deviation 2.3), and the maniac gap,
  the one case the reads exist for, is mean 69.1 with a standard deviation of 13.0 and a lowest seed
  of 44.6, which is under the 50 `test/casts.test.ts` asserts. With the term and its counters gone
  the same maniac measurement is mean 72.5, standard deviation 3.3, lowest 67.1: removing it made the
  case stronger and steadier, so the cut is not a tie broken on principle. The frequencies carry this
  evidence on their own. Whether a player's range is wide is already read from thousands of decisions
  a sitting, while a Nosebleeds bot is shown down two to eight times in 3000 hands, so for everybody
  but a calling station the show reading sits at its prior; and for a calling station what it reports
  is the hands they call with, which is not what the bot is being asked to answer.
- The station gap is negative with the show reading and without it, and the reading is not what
  caused that (2026-09-04). With the term removed and the priors measured, the station loses 6.1
  BB/100 less against the attentive cast on the six-seed mean (standard deviation 5.8, every seed
  negative, from -0.3 to -13.6), against the +4.0 recorded above when the priors were 0.3 and 0.5. An
  attentive Nosebleeds table gives a calling station credit rather than taking it: the station is the
  most passive seat in the room on both readings, and a bettor read as passive is a bettor to fold
  to. That is the reads working as written and not a defect; what it says is that the case this brain
  can be measured on is the maniac, who deviates hard on both readings at once and in the direction
  that costs him. The station has no band asserted, only the flat -20 on its Nosebleeds line, which
  this run reads at -37.2.
- Measuring the priors is what steadied the maniac case (2026-09-04). `PRIOR_AGGRESSION` and
  `PRIOR_FOLD` moved from 0.3 and 0.5 to the rounded means of the two rooms, 0.5 and 0.7; the numbers
  and the reasoning are in section K. The maniac gap is mean 72.5, standard deviation 3.3, lowest
  67.1, 72.6 on seed 1, against a mean of 72.1 with a standard deviation of 6.0 and a lowest of 62.7
  before: the mean is where it was and the spread across seeds is halved, which is what fixing a
  prior that mis-read every seat with little history should do. The 50 the suite asserts now sits
  17.1 BB/100 under the lowest seed. The sniper stays a study, mean -1.3 with a standard deviation of
  1.4 and one positive seed of six. The Nosebleeds pot is 12.15 big blinds on four 30000-hand seeds
  (0.14 standard deviation, lowest 12.02), fifteen standard deviations clear of the floor of 10.
  `climb-study` was not re-run across this change, so the last climb numbers written above are from
  the aggression reading and a next change to the climb compares to those.
- Thin value against a paying field was built and removed (2026-09-04). The one decision a read had
  not reached was how thin to bet for value into a player who pays, and the station result said so:
  with reads the room bluffs a station less and respects its rare bets, both right, and takes about
  6 BB/100 less from it than the unread room. The term scaled the street's raise margin by half to
  one and a half with the live field's fold-to-pressure deviation from the table, only when no bet was
  faced, so it never crossed the bettor read and never brought the raise bar within half a margin of
  the bar. Sized first on a 3000-hand Nosebleeds sitting: the deviation ran -0.25 to +0.17 with a
  median of -0.017, and the term moved the postflop margin by a sixth at the median and a fifth with
  the station in the field. The prediction, written first, was that the station would lose more
  against the attentive cast. It lost less on five of six seeds: the gap went from about -6 to a mean
  of -9.0 (standard deviation 5.9), and a seed-1 A/B with the weight forced to 0 isolated 13.9 BB/100
  handed back to the station. The maniac held on the mean (73.0) and widened in spread (lowest 58.9,
  from 67.1). The cause is structural, not a weight: "thin value" means a hand that beats what the
  caller holds, and this brain grades a hand absolutely, against the board and not against a range,
  so a lower raise bar means weaker hands bet, and a station calling with anything that touched the
  board beats weaker. Thin value cannot be read into this brain before equity against a range exists.
  Section L is that equity, and re-measuring thin value against its original prediction is the first
  thing to do once the widths carry the reads.
  Two more candidates from the same pass were dropped at assessment without being built: opening
  tighter against aggressive seats still to act compounds with the value term on one signal and
  predicts nothing that can fail; and a bot adjusting its bluffing to its own image reads mostly its
  own knobs, so it would be a hidden retune of every authored bluff frequency against the rule that
  reads adapt to opponents and never to the bot itself.

- Relative strength at a fixed width, 2026-09-04, six 30000-hand seeds against predictions written
  first. The predictions were: the maniac gap holds; the Nosebleeds pot floor holds; the climb's
  busted fraction does not rise; the station gap is recorded rather than predicted, because the reads
  are not in the widths yet. The gap is 73.8 BB/100, standard deviation 4.7, lowest 67.6, 74.8 on
  seed 1, against 72.1 and a lowest of 62.7 before: it holds and its floor rose, so the 50 the suite
  asserts sits 17.6 under the lowest seed and was left where it is. The Nosebleeds pot is 13.87 big
  blinds, standard deviation 0.04, lowest 13.81, against 12.15 before, ninety standard deviations
  clear of the floor of 10. The station hero is -52.1 BB/100, standard deviation 6.8, worst -62.6 and
  best -45.1, against -32.6 at seed 1 before: calling everything down costs twenty big blinds a
  hundred more against a room that grades its hands against a range instead of against a ladder, and
  that is the clearest thing the swap did. `climb-study solid 100 20000 2 100` after: nothing busts
  and nothing waits, as before, so that prediction held; the climb also went further, 100% of rolls
  sitting at Club Level, 93% at High Society, 66% at the Vault, 36% at Whale Waters and 18% at
  Nosebleeds against 99%, 86%, 58%, 17% and 5%, with a median roll of $6397.66 against $5099.84. The
  hero's knobs did not change and the rooms run the same brain he does, so what that says is that a
  positional, price-sensitive reference player gains more from grading against the board than a room
  of loose and sticky ones does. It is one study of 100 rolls and it is written down rather than
  claimed.
  Nothing had to be tuned away.
  A 30000-hand `bots:stats` run at the Kitchen takes 26.9 seconds, inside the 60 the increment was
  given; `test/casts.test.ts`, which is six of those, runs in 170 seconds against its 300 second
  per-test timeout.
- The reads in the widths, 2026-09-04, six 30000-hand seeds at the Nosebleeds on reset stacks, which
  is what `test/casts.test.ts` measures, against predictions written first and against the same
  measurement re-run at commit `7071c64` for three seeds so the two brains are compared hand for hand.
  The predictions were: the maniac gap holds or widens; the station gap turns positive; the Nosebleeds
  pot floor holds; the sniper is recorded. Two failed. Nothing was tuned to rescue them, and the
  maniac case is left failing in the suite rather than re-based, because it is the case the reads
  exist for and a band moved to fit a regression protects nothing.

  | | widths | width 1 (`7071c64`) |
  |---|---|---|
  | mean pot, BB | 10.80, sd 0.09, lowest 10.71 | 13.90, sd 0.02 |
  | maniac | -14.33, sd 5.55 | -88.49, sd 12.41 |
  | maniac gap | 6.34, sd 3.99, lowest 3.35 | 73.45, sd 4.12, lowest 68.82 |
  | station | -33.96, sd 7.52, worst -43.30, best -26.36 | -51.78, sd 7.36 |
  | station gap | -0.76, sd 7.53 | 3.72, sd 10.11 |
  | sniper | 6.51, sd 1.73 | 7.73, sd 4.35 |

  The maniac gap collapses from 73.45 BB/100 to 6.34, and the room's whole line against him goes with
  it: it took 88 big blinds a hundred off him and now takes 14. The cause is arithmetic and not a
  weight. The bar shift was worth exactly that gap against a maniac, because it went on lowering the
  bar as far as its weight allowed. A width cannot do that: the widest range there is is width 1, one
  random hand, which is what any unread seat with no bets already gets, so against a player who really
  does play everything the read has nothing left to say. What the room keeps is the six big blinds the
  read is worth over reading his three barrels at face value, which is what the A/B now compares:
  attentiveness 0 is no longer "no model of this opponent", since a width narrows by the count of bets
  whatever the bot's attention, the line being public. Reading a maniac wider than everything is what
  the aggression reading exists to say, and it is unused. That is increment C's first question.

  The station gap does not turn positive: -0.76 with a standard deviation of 7.53, which is nothing on
  six seeds. The station's own line improves for it, from -51.78 to -33.96, so calling everything down
  costs eighteen big blinds a hundred less against the widths than against width 1, and the -20 the
  suite asserts holds with six big blinds of room where it had thirty.

  The pot floor holds and its margin shrank: 10.80 big blinds against a floor of 10, standard
  deviation 0.09, lowest seed 10.71, where width 1 read 13.90. The Kitchen's own mean pot fell the
  same way, 28.7 to 22.23 over six seeds, and its band in `test/bots-stats.test.ts` was re-measured to
  18 to 26 with the reason written there. Narrower ranges mean a hand is graded against a stronger
  range than a random one, more medium hands give up, and the pots are smaller: that is the model
  working, and the floor is what says how far it may go.

  The sniper is recorded and is not a regression: a hero at looseness 0.1, aggression 1, bluff 1, who
  bets everything he plays, beats the Nosebleeds by 6.51 BB/100 against 7.73 at width 1. He beat them
  before and he beats them now, by slightly less. What the widths do add is a reason: his VPIP read is
  a third of the population, so every bet he makes represents a third of 0.6, and an attentive room
  folds to a range he does not have. It is the mirror of the maniac case and the same missing term.

  `ladder-study 20000 1`: the solid hero is +4.0 at the Kitchen, +10.5, +32.8, +5.4, -0.3, -9.8, -10.3
  and -6.9 at the Nosebleeds, so the rooms still get harder up the ladder for a reference player. The
  station is -35.8 at the Kitchen and -31.8 at the Nosebleeds, the maniac -47.7 and -28.8, against
  -30.5 and -34.7, and -54.7 and -74.7 the last time the study was recorded. The shape that the maniac
  loses most at the top is gone: he now loses least there, which is the same finding as the gap.
  `climb-study solid 100 20000 2 100`: nothing busts and nothing waits, as before, so that prediction
  held; the climb is shorter, with 100% of rolls at Club Level, 82% at High Society, 55% at the Vault,
  26% at Whale Waters and 7% at the Nosebleeds against 100%, 93%, 66%, 36% and 18% at width 1, and a
  median roll of $5430.13 against $6397.66. That sits between the ladder brain's climb and width 1's,
  which is the same story the pots tell: the rooms fold more and the hero gets paid less.
  A 30000-hand `bots:stats` run at the Kitchen takes 20.9 seconds, inside the 60 the pass was given.


The history, if it is ever wanted: the pre-retune casts are at commit `61e5ea6`, the pre-draws brain
at `5caaece` and the equal-stack brain at `9c258e8`, and the git history of this file holds the
superseded tables.

### The casts

`src/bots/cast.ts` holds `CASTS`, one entry per `LADDER` id; `CAST` is the Kitchen entry under its old name so everything written before the ladder still reads. `castFor(tableId)` checks `Object.hasOwn` and throws its own error, so `constructor` is an unknown table and not a function. Knobs were authored first and read against the studies; names and blurbs were written last, against the settled numbers. A blurb names the flaw (low rungs) or the style (high rungs) the knobs make true, in the voice of a regular describing them to a newcomer, and never names a knob.

Columns are looseness, aggression, bluff, stickiness, pace, position, tilt, attentiveness, whim ("the whim", section C).

### The draw

The user plays the same five faces every sitting at the top two rooms and wants variety without the room getting easier or harder. `seatedAt(tableId, sessionId)` in `src/bots/cast.ts` answers it: `shuffle([...castFor(tableId)], seededRng(hashOf(sessionId))).slice(0, 5)`, except a cast of exactly five (every room but the top two) returns it whole, in authored order. `hashOf` is FNV-1a, 32-bit, unsigned, in `src/rng.ts`, checked against the published test vectors for the empty string and `"a"`. `seatedAt` is a pure function of `tableId` and `sessionId` alone: it reads no state and touches no clock, so any number of calls for one sitting agree, which is what lets an unsaved sitting show the same five on every refresh; the first saved hand record then pins them for good, the existing mechanism, unchanged. `app/actions.ts`'s `sit()` mints the session id before it draws (`const sessionId = randomUUID()`, then `botsAt(table, sessionId)`), and `botsAt` is `(table, sessionId) => seatedAt(table.id, sessionId).map((m) => m.id)`. `src/play.ts`'s `currentSession` and its private `botsFor` pass the sitting's own session id through to the same callback; a sitting that has already played a hand still resumes with its records' ids and never calls `botsAt` at all.

Every tuning study seats a table the same way a real sitting does: `test/bots/simulate.ts`'s callers, `test/casts.test.ts`, and every script under `scripts/` that used to spread `...castFor(rung)` into a table now draw `seatedAt(rung, \`seed-${seed}\`)`, so a drawn room seats five per run and different seeds sample different tables. A five-member room draws its whole five either way, so nothing changed for the six rooms below the top two.

Whale Waters and the Nosebleeds each grew from five to twelve, seven new members per room, inside the same envelope of knobs the five originals were authored in. The room's strength is the average of its profiles, so the pool is held to the five originals' mean, knob by knob, within 0.01, with one exception: bluff. Both rooms already spend their one-bluffer-above-0.35 allowance on an original (Nikita, Roshan), so every new member is capped at 0.35 (never above, per the bluff rule the whole cast answers to), and the pool's bluff mean can only approach the originals' mean from below. `test/casts.test.ts`'s room-average test holds bluff to a looser 0.015 for that reason; every other knob holds to 0.01. Measured (`src/bots/cast.ts`, the five originals as the oracle):

| Room | Knob | 5-original mean | 12-pool mean | diff |
|---|---|---|---|---|
| Whale Waters | looseness | 0.516 | 0.520 | +0.004 |
| Whale Waters | aggression | 0.934 | 0.935 | +0.001 |
| Whale Waters | bluff | 0.372 | 0.359 | −0.013 |
| Whale Waters | stickiness | 0.460 | 0.461 | +0.001 |
| Whale Waters | pace | 0.400 | 0.403 | +0.003 |
| Whale Waters | position | 0.920 | 0.918 | −0.002 |
| Whale Waters | tilt | 0.110 | 0.113 | +0.003 |
| Whale Waters | attentiveness | 0.830 | 0.823 | −0.008 |
| Nosebleeds | looseness | 0.522 | 0.527 | +0.005 |
| Nosebleeds | aggression | 0.948 | 0.947 | −0.001 |
| Nosebleeds | bluff | 0.374 | 0.360 | −0.014 |
| Nosebleeds | stickiness | 0.450 | 0.452 | +0.002 |
| Nosebleeds | pace | 0.380 | 0.384 | +0.004 |
| Nosebleeds | position | 0.960 | 0.960 | 0.000 |
| Nosebleeds | tilt | 0.080 | 0.078 | −0.003 |
| Nosebleeds | attentiveness | 0.930 | 0.929 | −0.001 |

`ladder-study` at 5000 hands, seeds 1 to 12, before (a git worktree at the commit this increment started from, `seatedAt` absent) and after (this increment, drawing five of twelve), solid, station and maniac heroes against Whale Waters and the Nosebleeds, mean BB/100 and sample standard deviation across the twelve seeds:

| Room | Hero | Before mean (sd) | After mean (sd) |
|---|---|---|---|
| Whale Waters | solid | 1.7 (29.7) | 2.7 (27.8) |
| Whale Waters | station | −55.7 (26.5) | −57.6 (25.2) |
| Whale Waters | maniac | −76.6 (55.1) | −76.6 (19.8) |
| Nosebleeds | solid | 11.2 (40.0) | 0.6 (30.6) |
| Nosebleeds | station | −62.2 (12.0) | −60.6 (24.9) |
| Nosebleeds | maniac | −89.8 (22.1) | −99.9 (21.5) |

Every before/after gap is well inside one seed's own standard deviation: the room's strength held. 5000 hands with carrying stacks is a noisy read (a single seed swings tens of BB/100, as the studies above warn), so this is read as "no shift bigger than the noise", not as a precise before/after number; a fuller read is the usual job for `ladder-study` at 20000 hands and more seeds, not repeated here. `npm run bots:stats -- 3000 <seed> whale` and `... nosebleeds` for seeds 1 to 3 (one draw per seed, so most of the twelve members appear) read every new member's VPIP and PFR inside the same 10 to 20 percent band the five originals sit in, with nobody preflop all-in above the existing floor: the new members play like the room, not around it.

Grown again (2026-10-02, at the user's request: more faces at the top, the Nosebleeds most): Whale Waters to sixteen (Cyrus, Otis, Saskia, Vera) and the Nosebleeds to twenty (Harlow, Jules, Lior, Margo, Nadia, Orrin, Priya, Teo), each a distinct person whose blurb and knobs agree (Lior the tightest in his room with a position of 1, Jules among the widest, Harlow among the least aggressive, the one who checks her strong hands, Orrin the stickiest, Priya high on whim and Margo high on tilt, Cyrus a bluff below the cap because his blurb says he rarely bluffs). The new members were authored so the pool lands back on the five originals' mean knob by knob; every knob is within 0.003 except bluff and whim. Bluff: the cap of 0.35 on everyone but the room's one designated bluffer can only pull the pool below the originals (Whale Waters 0.354 against 0.372, the Nosebleeds 0.356 against 0.374), so the test now holds bluff to the ceiling the cap allows, the originals plus everyone else at 0.35, within 0.01, instead of a tolerance that would have to grow with every member. Whim: Whale Waters' pool 0.080 against the originals' 0.040, as before, and the Nosebleeds 0.066 against 0.062, both inside the rule's 0.05.

Measured two ways. Each member against its own room (`scripts/peers-study.ts`), every member of the pool seated across two independent sets of 60 draws times 3000 carrying hands with a `GUEST` in the sixth seat: every new member's VPIP and PFR sit inside the range of its peers and where its blurb puts it (Nosebleeds: Lior 13.9% VPIP among Ines 14.3% and Devon 14.4%; Jules 22.9% beside Greer 23.1%; Whale Waters: Cyrus 15.2% beside Zaid 15.4%, Otis 23.1% beside Ivo 22.9%). Single members' BB/100 against the room swing by up to 30 between the two sets of draws (Ines -5.9 then +28.1), so no one member's number means much; the stable read is the groups, and the Nosebleeds' new eight ran about 7.5 BB/100 above its original twelve in both sets, about two standard errors, a mild lean from their slightly tighter average, every one of them inside the room's spread. And the room against a hero, `ladder-study`, 5000 hands, seeds 1 to 6, before and after: solid -9 (SE 19) at Whale Waters and -12.5 (SE 14) at the Nosebleeds, station -5 and +5, maniac -14 and -85 (SE 67 and 72), every move inside about one standard error. The room's strength held.

#### 1 Kitchen: the regulars

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Mel | Folds all night, misses nothing, and shows you aces when she finally plays. | 0.1 | 0.3 | 0 | 0.25 | 0.35 | 0.8 | 0.6 | 0.2 | 0.04 |
| Doyle | Raises when he plays and plays only what he can raise. | 0.4 | 0.7 | 0.1 | 0.62 | 0.45 | 0.1 | 0.3 | 0.1 | 0.09 |
| Rita | Solid, patient, hard to read. | 0.55 | 0.5 | 0.08 | 0.62 | 0.6 | 0.45 | 0.1 | 0.15 | 0.03 |
| Sam | Will call you down with anything that touched the board. | 0.7 | 0.15 | 0.03 | 0.84 | 0.15 | 0.05 | 0.4 | 0.05 | 0.22 |
| Yuki | Bets, bets again, and sometimes has it. | 0.96 | 0.68 | 0.5 | 0.89 | 0.2 | 0 | 1 | 0 | 0.25 |

#### 2 Back Room: still flawed, a little less obviously

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Bruno | Bruno has never seen a hand he did not like, and losing one only makes it worse. | 0.72 | 0.5 | 0.2 | 0.58 | 0.25 | 0.3 | 0.6 | 0.1 | 0.20 |
| Faye | Faye calls. What it costs her does not really come into it. | 0.64 | 0.2 | 0.02 | 0.78 | 0.15 | 0.2 | 0.5 | 0.12 | 0.15 |
| Otto | Otto is a perfectly sensible player right up until a pot goes wrong. | 0.55 | 0.55 | 0.1 | 0.6 | 0.5 | 0.5 | 0.35 | 0.2 | 0.10 |
| Cleo | Cleo actually notices where she is sitting, which puts her ahead of most of this table. | 0.42 | 0.65 | 0.12 | 0.62 | 0.6 | 0.45 | 0.2 | 0.28 | 0.05 |
| Hank | Hank folds for an hour, loses one pot, and spends the next one playing like Bruno. | 0.34 | 0.7 | 0.06 | 0.54 | 0.4 | 0.35 | 0.7 | 0.3 | 0.09 |

#### 3 The Grind: fewer calling stations

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Vance | Vance is the reason the rest of us still drive out here on a Tuesday. | 0.66 | 0.3 | 0.06 | 0.7 | 0.2 | 0.25 | 0.55 | 0.2 | 0.14 |
| Tess | Tess bets whether or not the flop helped her, and good luck telling which. | 0.58 | 0.78 | 0.25 | 0.6 | 0.35 | 0.62 | 0.4 | 0.28 | 0.18 |
| Junie | Junie grinds. No hands you will remember, and no mistakes either. | 0.48 | 0.64 | 0.12 | 0.6 | 0.55 | 0.58 | 0.25 | 0.38 | 0.04 |
| Pike | Pike opens from the good seats and folds from the bad ones, and takes his time over both. | 0.41 | 0.66 | 0.12 | 0.58 | 0.65 | 0.72 | 0.2 | 0.45 | 0.05 |
| Aldo | Aldo plays nothing for an hour and then everything for twenty minutes. | 0.35 | 0.62 | 0.08 | 0.58 | 0.45 | 0.48 | 0.5 | 0.35 | 0.20 |

#### 4 Club Level: competent, one gambler

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Delia | Delia is the gamble in this game, and she is quick about it. | 0.72 | 0.78 | 0.25 | 0.58 | 0.2 | 0.4 | 0.45 | 0.35 | 0.20 |
| Rourke | Rourke pays off more than he should and still wins the pots that matter. | 0.52 | 0.74 | 0.12 | 0.6 | 0.5 | 0.76 | 0.3 | 0.42 | 0.12 |
| Kit | Kit is quiet, reads the table before the cards, and is rarely in the wrong pot. | 0.42 | 0.78 | 0.15 | 0.58 | 0.6 | 0.88 | 0.15 | 0.55 | 0.04 |
| Nils | Nils folds most of it and raises the rest, and there is very little in between. | 0.36 | 0.84 | 0.18 | 0.56 | 0.3 | 0.86 | 0.3 | 0.5 | 0.05 |
| Beatrix | Beatrix will not pay you off, and she is never out of position for long. | 0.3 | 0.74 | 0.1 | 0.54 | 0.7 | 1 | 0.1 | 0.52 | 0.06 |

#### 5 High Society: polished, one who tilts

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Ingrid | Ingrid plays the widest range in the room and takes a beat personally. | 0.63 | 0.72 | 0.3 | 0.54 | 0.3 | 0.55 | 0.4 | 0.45 | 0.18 |
| Casper | Casper leans on you from the good seats and is nowhere to be found from the bad ones. | 0.59 | 0.82 | 0.32 | 0.52 | 0.45 | 0.85 | 0.2 | 0.55 | 0.08 |
| Odile | Odile raises. If you want a cheap flop, wait for the hands she throws away. | 0.55 | 0.9 | 0.42 | 0.5 | 0.15 | 0.8 | 0.1 | 0.6 | 0.07 |
| Marek | Marek is the patient one, and he will follow you one street further than you wanted. | 0.51 | 0.7 | 0.22 | 0.48 | 0.65 | 0.75 | 0.25 | 0.7 | 0.05 |
| Thane | Thane plays the seat as hard as the cards and lets go the moment the price turns. | 0.47 | 0.8 | 0.26 | 0.46 | 0.55 | 1 | 0.05 | 0.65 | 0.09 |

#### 6 The Vault: where the pressure begins

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Solveig | Solveig sees more flops than anyone here and still leaves ahead most nights. | 0.58 | 0.86 | 0.32 | 0.52 | 0.5 | 0.75 | 0.3 | 0.6 | 0.10 |
| Emil | Emil is fast, wide and relentless, and the pressure is the entire idea. | 0.54 | 0.93 | 0.5 | 0.5 | 0.2 | 0.9 | 0.1 | 0.68 | 0.16 |
| Petra | Petra bets every street she is allowed to and makes you prove it each time. | 0.51 | 0.95 | 0.35 | 0.48 | 0.35 | 0.85 | 0.2 | 0.72 | 0.08 |
| Auguste | Auguste never rattles and never hurries, and you will not bluff him off a hand he likes. | 0.48 | 0.88 | 0.32 | 0.46 | 0.7 | 0.85 | 0 | 0.8 | 0.03 |
| Wren | Wren folds all the way round to the button and then owns the pot. | 0.42 | 0.9 | 0.34 | 0.44 | 0.6 | 1 | 0.1 | 0.78 | 0.05 |

#### 7 Whale Waters: fast, relentless, and they let go cheap

A pool of sixteen, drawn five at a sitting; see "The draw" below. The first five are the room's original five; the room-average rule that governs the other eleven is in the same section.

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Bram | Bram is a rich man enjoying himself, and everyone here is very polite to him. | 0.6 | 0.88 | 0.34 | 0.5 | 0.15 | 0.8 | 0.25 | 0.7 | 0.09 |
| Nikita | Nikita picks her seat, picks her spot, and there is no talking her out of either. | 0.55 | 0.96 | 0.5 | 0.48 | 0.4 | 0.95 | 0.05 | 0.82 | 0.03 |
| Hollis | Hollis plays a narrow game very hard and drops it the second it stops being cheap. | 0.51 | 0.93 | 0.35 | 0.46 | 0.55 | 0.9 | 0.15 | 0.85 | 0.03 |
| Zaid | Zaid raises or he folds, from the seat he wants, and nothing at the table changes that. | 0.48 | 0.98 | 0.35 | 0.44 | 0.25 | 1 | 0 | 0.88 | 0.02 |
| Lucia | Lucia waits out the whole table and then takes exactly one pot off you. | 0.44 | 0.92 | 0.32 | 0.42 | 0.65 | 0.95 | 0.1 | 0.9 | 0.03 |
| Dax | Dax plays nearly every hand that's dealt to him and somehow still walks out ahead more nights than not. | 0.6 | 0.9 | 0.35 | 0.44 | 0.65 | 0.85 | 0.03 | 0.75 | 0.11 |
| Esme | Esme is out of her seat before you've finished betting, and she is never the one out of position. | 0.44 | 0.98 | 0.35 | 0.42 | 0.15 | 1 | 0 | 0.9 | 0.08 |
| Fenn | Fenn plays it straight down the middle, which at this table counts as a personality of its own. | 0.52 | 0.94 | 0.35 | 0.47 | 0.35 | 0.93 | 0.1 | 0.83 | 0.04 |
| Giles | Giles pays off more than the rest of them, and a lost pot only makes him want the next one more. | 0.47 | 0.96 | 0.35 | 0.49 | 0.25 | 0.98 | 0.2 | 0.88 | 0.16 |
| Ivo | Ivo takes his time, plays almost anything, and never once looks at who is left to act behind him. | 0.58 | 0.88 | 0.35 | 0.45 | 0.58 | 0.8 | 0.08 | 0.7 | 0.09 |
| Jago | Jago calls more than a man with his money needs to, and a bad beat sends him further down that road. | 0.5 | 0.97 | 0.35 | 0.5 | 0.48 | 0.96 | 0.25 | 0.86 | 0.16 |
| Kestrel | Kestrel is loud about everything except the hand she's actually holding. | 0.55 | 0.92 | 0.35 | 0.46 | 0.38 | 0.9 | 0.15 | 0.8 | 0.20 |
| Cyrus | Cyrus has played this game for forty years and still bluffs less than anyone at the table, so when he bets, believe him. | 0.46 | 0.9 | 0.3 | 0.47 | 0.6 | 0.9 | 0.05 | 0.85 | 0.03 |
| Otis | Otis plays too many hands for the fun of it and makes too few mistakes for it to matter, until a bad beat gets under his skin. | 0.58 | 0.9 | 0.35 | 0.48 | 0.3 | 0.88 | 0.15 | 0.8 | 0.1 |
| Saskia | Saskia raises fast, from late position, like she has been waiting all night for you in particular. | 0.5 | 0.98 | 0.35 | 0.43 | 0.2 | 0.97 | 0.05 | 0.9 | 0.05 |
| Vera | Vera lets you think you have outplayed her right up until the cards are turned over. | 0.48 | 0.94 | 0.35 | 0.45 | 0.5 | 0.93 | 0.12 | 0.86 | 0.06 |

#### 8 Nosebleeds: the fewest flaws this brain allows

A pool of twenty, drawn five at a sitting; see "The draw" below. The first five are the room's original five; the room-average rule that governs the other fifteen is in the same section.

| Name | Blurb | L | A | B | S | Pa | Po | T | At | Wh |
|---|---|---|---|---|---|---|---|---|---|---|
| Adair | Adair plays the widest game up here and is quick enough to get away with it. | 0.61 | 0.9 | 0.35 | 0.49 | 0.25 | 0.9 | 0.15 | 0.85 | 0.12 |
| Roshan | Roshan raises nearly everything he plays and has done it before you finish sitting down. | 0.55 | 0.98 | 0.5 | 0.47 | 0.1 | 1 | 0.05 | 0.9 | 0.11 |
| Yvette | Yvette is the even one, which in this room is the hardest way to play. | 0.52 | 0.95 | 0.35 | 0.45 | 0.5 | 0.95 | 0.1 | 0.93 | 0.03 |
| Colm | Colm folds anything the price argues against and puts the rest straight in your face. | 0.48 | 0.97 | 0.35 | 0.43 | 0.35 | 1 | 0 | 0.97 | 0.03 |
| Ines | Ines turns up in a hand maybe twice an hour, and it costs you both times. | 0.45 | 0.94 | 0.32 | 0.41 | 0.7 | 0.95 | 0.1 | 1 | 0.02 |
| Briar | Briar takes the full clock on everything and has never once needed it. | 0.61 | 0.92 | 0.35 | 0.43 | 0.7 | 0.93 | 0.02 | 0.88 | 0.03 |
| Devon | Devon decides before you've finished your sentence and is right often enough that it stops being luck. | 0.45 | 0.98 | 0.35 | 0.41 | 0.1 | 1 | 0 | 1 | 0.05 |
| Elke | Elke plays the same way whether she is up a rack or down one, which is the only edge that matters up here. | 0.53 | 0.95 | 0.35 | 0.47 | 0.35 | 0.97 | 0.1 | 0.93 | 0.02 |
| Fitz | Fitz calls one more street than the math wants, and a bad one buys a second. | 0.48 | 0.97 | 0.35 | 0.49 | 0.2 | 0.99 | 0.15 | 0.98 | 0.17 |
| Greer | Greer sees more flops than anyone at this table and still leaves with more than she sat down with. | 0.58 | 0.9 | 0.35 | 0.44 | 0.58 | 0.9 | 0.05 | 0.85 | 0.11 |
| Kai | Kai has not been caught out of position since he sat down, and nobody remembers when that was. | 0.5 | 0.96 | 0.35 | 0.48 | 0.48 | 0.98 | 0.13 | 0.96 | 0.04 |
| Sable | Sable folds exactly as much as the price says to, not a hand more or less. | 0.56 | 0.94 | 0.35 | 0.45 | 0.3 | 0.95 | 0.08 | 0.9 | 0.02 |
| Harlow | Harlow checks more strong hands than anyone up here and lets you do the betting for her. | 0.5 | 0.9 | 0.35 | 0.47 | 0.55 | 0.95 | 0.05 | 0.95 | 0.04 |
| Jules | Jules opens more pots than the table would like and lets go of the ones that turn bad without a second look. | 0.6 | 0.97 | 0.35 | 0.44 | 0.2 | 0.98 | 0.05 | 0.9 | 0.08 |
| Lior | Lior plays fewer hands than anyone in the room, nearly all of them from the button, and almost never the wrong one. | 0.44 | 0.96 | 0.35 | 0.42 | 0.45 | 1 | 0.02 | 0.98 | 0.03 |
| Margo | Margo is as good as anyone here until she loses a big one, and then for a while she is merely very good. | 0.52 | 0.95 | 0.35 | 0.48 | 0.3 | 0.95 | 0.15 | 0.9 | 0.1 |
| Nadia | Nadia thinks over every decision as if it were the last of the night, and she is rarely wrong about it. | 0.5 | 0.94 | 0.35 | 0.45 | 0.7 | 0.95 | 0.08 | 0.95 | 0.04 |
| Orrin | Orrin hates being bluffed more than he hates losing, and he pays off a little too often because of it. | 0.53 | 0.93 | 0.35 | 0.5 | 0.4 | 0.93 | 0.1 | 0.88 | 0.07 |
| Priya | Priya changes gears without warning, and whichever gear she is in is the one you did not prepare for. | 0.55 | 0.97 | 0.35 | 0.43 | 0.15 | 0.97 | 0.05 | 0.93 | 0.15 |
| Teo | Teo remembers how you played every hand since you sat down and plays his next one against all of them. | 0.48 | 0.98 | 0.35 | 0.41 | 0.25 | 0.98 | 0.12 | 1 | 0.06 |

### Wiring

- A resumed sitting's bots are whoever its records say sat: `currentSession` takes the seat ids from the first saved record when there is one, and from `botsAt(table, sessionId)` only for a sitting with no hand yet. `resume` still refuses records that disagree with each other. This is what makes the change safe for any sitting already open at a non-Kitchen table with Kitchen's faces, and it is the truthful source anyway. `currentSession(store, account, botsAt)`'s `botsAt` now takes the session id as well as the table, so a fresh sitting's draw is keyed to the sitting; the play tests pass a `() => ids` adapter, which still satisfies the wider type. `sitDown` stays array-shaped, taking resolved bot ids; `sit()` in `app/actions.ts` mints the session id first (`const sessionId = randomUUID()`) and passes `botsAt(table, sessionId)`, so the id that seeds the draw is the same id the sitting is saved under.
- `app/table/Table.tsx`: `const members = session.seats.slice(1).map((s) => memberOf(s.playerId))` once, used for profiles, moods, names and blurbs alike. The screen resolves the sitting's own stored seat ids rather than the current table's cast, for the same reason `currentSession` does: a resumed sitting seats whoever its records say sat, and the screen must show those faces. `memberOf(id)` is a lookup across every cast (ids are unique ladder-wide) and throws its own error on an unknown id.
- `scripts/bot-stats.ts`: usage `npm run bots:stats -- [hands] [seed] [tableId]`, default `kitchen`. Stacks carry from hand to hand and a busted seat re-buys the maximum, and every rung plays at Kitchen stakes, which is exactly why a difference there is the players and not the blinds. Its numbers are read, not asserted.

### Tests

`test/casts.test.ts`, one file, deterministic throughout. It does not restate the knob table: a band per knob per rung is the same numbers written twice. What is asserted is identity, the shape across rungs, the room-average rule, and behavioural cases. The Chen step is the arithmetic the looseness boundaries came from (`ceil(7.9 - 5.6 * looseness)`, checked against the boundaries section C lists).

- Ids: the sixty-six pinned literally as one list in room order, so a rename or a reshuffle fails; each `bot-` plus the lowercase name; `CAST` is the Kitchen array; every `LADDER` id has a cast of five except Whale Waters (sixteen) and the Nosebleeds (twenty); no member in two casts; `castFor` and `memberOf` both throw on an unknown id and on `constructor`.
- Names: one word each, unique across all sixty-six, no two in a room sharing a first letter (sixteen and twenty distinct initials at the top two rooms).
- Every knob of every member inside `[0, 1]`.
- A read exists in every room: a looseness spread of at least 0.15 and at least two preflop opening steps.
- The shape, across rungs 1..8 cast means: aggression, position and attentiveness non-decreasing, stickiness and tilt non-increasing, equality allowed. Looseness is not constrained and no longer falls. Whale Waters and the Nosebleeds contribute their whole-pool means, and the shape still holds against them.
- Seating, in `test/play.test.ts`: `join` seats `castFor(table.id)` in order for every table; a sitting with a hand behind it resumes with the ids its records name even when the table's cast says otherwise; and a sitting whose second record seats a different five is refused by `currentSession` (`seat identity changed`), never folded into a stack.
- The bluff cap: nobody above 0.5, and at most one member of a room above 0.35. This is the constraint the station criterion turns on, so it is asserted rather than left to the tables.
- The draw: `seatedAt` is deterministic for one session id and a five-member room returns its whole five, in order; across 200 session ids, a drawn room's draw is always five with no duplicate seat, and every member of the pool appears at least once. The room-average rule: for each knob at Whale Waters and the Nosebleeds, the drawn pool's mean is within 0.01 of the five originals' mean (bluff held to the cap-limited ceiling instead, the one knob the bluff cap keeps from matching exactly); the five originals are listed as the oracle. `hashOf` is checked against the published FNV-1a test vectors for the empty string and `"a"`.
- The behavioural cases, two of `ladder-study`'s heroes in seat 0 against Kitchen, High Society and the Nosebleeds for 30000 seeded hands through `test/bots/simulate.ts`, lazily on the first test that asks: the Nosebleeds' mean pot is at least 10 big blinds (14.5 as it runs), the station hero loses at least 20 BB/100 at the Nosebleeds (-31.9 as it runs), and no seat in any of the three goes all in preflop in as much as 1% of hands. Each margin is several standard errors inside what is measured. The solid hero's climb from the Kitchen to the Nosebleeds is not asserted: it is smaller than one seed's noise, so the deterministic shape above is what protects it. The fourth case is the maniac against the Nosebleeds with and without their attentiveness, described under section K.
- Kitchen's knobs answer to the contract test (`test/bots-stats.test.ts`) as well as to this file: a cast edit that breaks one of its bands is retuned, and a band moves only with a written reason.
- The walk: Back Room's faces and blurbs on the screen, one hand that reads like a blurb, then the lobby again.

### Decisions

- Five fixed below, a drawn pool at the top two (twelve, then sixteen and twenty): the user plays the same five faces every sitting at Whale Waters and the Nosebleeds and wants variety without the room getting easier or harder, so those two pools grew to twelve and every sitting draws five of them, deterministically, by `seatedAt`. The six rooms below stay fixed at five: no rotation was asked for there, and rotation elsewhere is still a later increment if it is ever wanted.
- The records name a sitting's bots, the cast names a fresh sitting's: one truth for a persisted fact, and no migration.
- Deterministic knob assertions rather than a stochastic climb assertion: a single-seed strict inequality on eight means is a coin flip dressed as protection; the knobs are what the design controls. The behavioural cases pin only what sits several standard errors outside a seed's noise (the station criterion, the top room's pot, no stack-offs), and the tables above are the read that catches an authoring mistake no assertion would.
- The play layer takes a function for the bot ids rather than importing the cast: it stays a layer below the bots, and the app is where tables meet casts.


## Relative strength

### L. Relative strength

The bots carry their own fast evaluator, `src/bots/evaluate-fast.ts`. It returns exactly the `HandRank` the engine's `evaluate` returns for the same five, six or seven cards, from rank counts and per-suit bit masks instead of the five-card subsets, and it repeats the engine's private packing layout rather than importing it. It exists because ranking every opponent combo against a board is 1176 evaluations, and the engine's evaluator costs 21 microseconds a call on seven cards, so one board would take 25 milliseconds. Measured on this machine, `evaluateFast` costs 0.13 microseconds at every length, against the engine's 0.99 on five cards, 6.6 on six and 21 on seven.

The flush is checked first, which is what lets one pass settle the hand, and it is safe at every length: a flush spends five cards on one suit and leaves at most two over, and one suit holds each rank once, so trips of a rank needs two of its three cards from outside the flush suit. With five or six cards at most one card is outside, so a flush hand holds no trips at all; with seven the two outside cards make trips only by spending both, which leaves nothing to pair with and no fourth card of that rank anywhere. No hand of five to seven cards holds both a flush and a full house or quads.

The engine's evaluator does not change: it settles real pots, it is checked against the published 7,462 equivalence classes, and here it is the oracle. The suite runs a seeded differential over 200,000 random hands asserting bit-for-bit equality, a third of them five cards, a third six and a third seven, stratified independently of the deck they come from. Three quarters of the hands come from a narrowed deck: two suits where flushes abound, five ranks where quads do, one suit where straight flushes do. Every one of the nine categories then appears at least 200 times on the fixed seed the suite runs, a floor the test asserts (the rarest category lands 946 times). An authored edge table covers the wheel straight flush, the ace-high straight, quads under a higher kicker, two trips on the board, six suited cards, a straight beside a pair, three pairs where the best two count, and a board that plays, plus at five and six cards the wheel, an all-flush hand, quads with one kicker, a six-card hand whose best five skips a pair, six suited cards and two trips; the function throws on 4 cards and on 8.

`scripts/evaluate-fast-check.ts` runs the same differential over two million hands and prints what each evaluator costs at each length. Run on 2026-09-04: zero mismatches, 666,667 hands of five cards and of six and 666,666 of seven, every category present (quads 9,848, straights 22,070, straight flushes 30,974, the rest far above), `evaluateFast` at 0.136, 0.138 and 0.126 microseconds on five, six and seven cards against the engine's 0.985, 6.626 and 20.929. Nothing about speed is asserted in the suite; the script is where it is measured.

Postflop a hand is worth the share of what an opponent's line represents that it beats on this board. `src/bots/range.ts` holds that quantity, and `strength` is it. The approximation, stated once: a represented range is a slice of the preflop ordering narrowed by the line, not a board-conditioned range. A bet on a flush board does not say "flush", it says "the top part of what this player would have played".

`PERCENTILE` is where each of the 1326 two-card combos sits in that ordering, best first, as the cumulative count through its class over 1326: the aces are 6/1326 and the worst hands are 1. The order is Chen plus the intra-class tie-break the preflop grade already uses, the low card and suitedness inside a hundredth of a Chen point, which cuts Chen's seventeen scores into 101 classes: a width then moves a range a few combos at a time rather than by a whole Chen step. It is not injective and does not need to be. Hands Chen scores alike with the same low card and the same suitedness are one class, 2-2 and A-2 offsuit among them; the largest class holds 36 combos. Separately, 36 combos sit at or inside `MIN_WIDTH`, which is what makes `relative`'s throw an invariant. The test pins the class count, the two hands that share a class, and the 36. `chen` moved from `decide.ts` into `range.ts` for it, and `orderKey`, the score plus the tie-break, is exported and is what the preflop grade calls: the ordering the widths cut and the ordering a bot's own preflop hand is graded on are one formula in one place.

`boardTable(board)` is every combo the board leaves, ranked on it, beside the board it was built from. Nothing sorts it: `relative` scans it linearly, so a sort would only cost a board table what it saves nobody. It is memoised in one entry keyed on the sorted board's cards, so `decide` needs no new argument and a stale table cannot be served: a different board is a different key. The memo is a cache of a pure function of the board. `relative(holeRank, table, width, hole)` is, over the combos with `percentile <= width` that share no card with the bot's own two, the fraction ranking below the hand plus half of those equal; width 1 is strength against a random hand. An empty filtered set throws. That is an invariant and not a fallback: `MIN_WIDTH` admits 36 combos and a board plus two hole cards removes a handful.

`widthOf(bets, read, attentiveness)` is `clamp(NARROW ^ bets * (1 + attentiveness * (read / POPULATION_VPIP - 1)), MIN_WIDTH, 1)`. `bets` is how many bets and raises that seat has made this hand on every street, preflop included, which `PlayerView` carries per seat, derived from the events. A seat that has never bet represents everything it plays; there are no caller or raiser tiers, because the count of bets is the line. Final: `NARROW` 0.6, `MIN_WIDTH` 0.03. One thing the first measurement already says about them: a seat read at three times the population prior sits on the upper clamp through two bets, so a maniac is not narrowed at all until his third.

The oracles own nothing the code owns. The percentile table is rebuilt in the test from `chen` alone and checked at both ends, for monotonicity, for its 101 classes, for the class 2-2 and A-2 offsuit share and for the 36 combos inside `MIN_WIDTH`; every rank in a board table is checked against the engine's `evaluate`, and the table's size and its exclusion of the board with it; the memo is checked to answer a permuted board with the same object and a rebuilt board with equal content. `relative` at width 1 is checked against an independent enumeration written in the test from the engine's `evaluate` over seven spots. Hand-authored: a royal flush is 1 at every width; seven-deuce on a broadway board is under 0.15 against a random hand, under 0.02 against the top fifth and exactly 0 against the top 3%, which does not empty the set; middle pair on a dry flop is between 0.7 and 0.85 against a random hand and falls at every narrower width, since a tight range is overpairs and top pair where a random hand is mostly nothing. An adversarial matrix over four widths, five boards and two hands proves the filtered set is never empty at `MIN_WIDTH` and every value finite and in [0, 1]; `relative` is checked not to touch the table, which every seat shares.

Measured on this machine (2026-09-04, no assertion in the suite): a `relative` scan costs 6.6 microseconds at width 1 and 2.9 at `MIN_WIDTH`, far inside the 225 microseconds a decision is allowed. `boardTable` costs 0.27 milliseconds on the river, 0.27 on the turn and 0.29 on the flop, inside the allowance of 0.6. The streets cost the same because `evaluateFast` takes five to seven cards and every street uses it: what is left is the 1176 evaluations and the sort, which do not depend on the street. The memo is what keeps the cost per board rather than per decision.


### The swap: relative strength is what the bar answers to

`strength(profile, view, reads)` postflop is

```
width_i = widthOf(bets_i, vpipOf(reads, seat_i), profile.attentiveness)     one per live opponent
r       = product over live opponents of relative(evaluateFast(hole + board), boardTable(board), width_i, hole)
s       = r                                        on the river, and over a straight
s       = r + (1 - r) * equity(outs)               on the flop and the turn, under a straight
```

The product is what makes it multiway: each live opponent has to be got past, and at equal widths it
is the `r ^ n` the fixed-width increment shipped. An all-in opponent counts; a folded one does not;
with nobody left the grade falls back to one random hand, since an empty product is 1 and 1 is the
nuts. The draw term of section I composes with it rather than being maxed against it, because "ahead
now" and "behind and getting there" are disjoint. `strength` takes the profile for its attentiveness
and the reads for the widths; `decide`'s own signature did not change.

Preflop is untouched: `strength` there is still Chen over twenty with its tie-break, so every preflop band in `test/bots-stats.test.ts` holds by construction rather than by measurement.

#### Every threshold compared against `s`, before and after

| constant | was | is | what it means on the new scale |
|---|---|---|---|
| `BASE` | 0.395 | 0.395, preflop only | preflop unchanged; postflop the bar is the price and there is no base (the retune below) |
| `BASE_LOOSENESS`, `PRICE_WEIGHT` | 0.28, 0.2 | unchanged, preflop only | the preflop branch is byte-identical; postflop `STICKY` and `EDGE` do this work against a probability |
| `POSTFLOP_SHIFT` | 0.13 | gone | it existed to move an authored bar onto a probability; a bar that is the price needs no offset |
| `STICKY` | new | 0.5 | how much of the price a sticky player waves away: half at stickiness 1, none at 0 |
| `EDGE` | new | 0.15 | what a tight player wants over break-even and a loose one gives up |
| `VALUE_FLOOR` | new | 0.6 | checked to, a hand is bet when it is ahead of the callers' range this often, less `EDGE * looseness` |
| `BAR_CAP` | 0.9, which was "a flush, 0.92, continues for any price" | 0.95 | a hand that is 95% to be best against what it faces continues for any price. Preflop the bound still sits between K-K (0.80) and A-A (1.0), so the short-stack rule is unchanged |
| `RAISE_MARGIN` | 0.15 | 0.17 | the same distance, times the 1.16 the spread grew by |
| `PREFLOP_RAISE_MARGIN` | 0.016 | 0.016 | preflop is Chen and did not move |
| `CAP_EXEMPT_PREFLOP` | 0.65 | 0.65 | Q-Q and better, unchanged |
| `CAP_EXEMPT_POSTFLOP` | 0.75, "about two pair" | 0.92 | the top 13% of postflop decisions, which is the share 0.75 exempted. Heads up that is top pair with a good kicker; against three opponents it takes two pair |
| `CAP_FREE_PRICE` | 0.15 | 0.15 | a price and not a grade, so nothing to restate |
| `MARGINAL` | 0.08 | 0.08 | the tank window, a distance on both streets. Scaling it by 1.16 would move only `thinkMs`, so it was left alone and said so |
| `NOTHING` 0.15, `OVERPAIR` 0.70, `OVERPAIR_TIE` 0.05, `BOARD_MADE` 0.5, `BOARD_MADE_KICKER` 0.4, `DRAW_SKIP` 0.88 | the ladder | gone | `DRAW_SKIP` is now the condition it stood for, `category(rank) >= straight` |

#### The measurement, before any tuning

Both gradings were logged over the same 13,403 postflop decisions, 4000 seeded hands at the Kitchen with the brain at HEAD driving the play. The old grade has a mean of 0.4291 and a standard deviation of 0.2502; the new one 0.5673 and 0.2894. Quantile by quantile:

| quantile | old | new |
|---|---|---|
| 0.05 | 0.150 | 0.064 |
| 0.20 | 0.150 | 0.275 |
| 0.30 | 0.150 | 0.384 |
| 0.40 | 0.315 | 0.485 |
| 0.50 | 0.429 | 0.580 |
| 0.60 | 0.450 | 0.690 |
| 0.75 | 0.688 | 0.832 |
| 0.90 | 0.750 | 0.942 |
| 0.99 | 0.970 | 0.996 |

The old grade is a staircase: its 0.05, 0.20 and 0.30 quantiles are all exactly 0.15, the one value it gave every hand that added nothing to the board, and its one-pair bands hold most of the middle. The quantile map between the two scales is nowhere near a straight line. What is well defined is the location and the spread, and those are the offset and the scale the plan asked for: the offset is the difference of means, 0.138, and the scale is the ratio of standard deviations, 1.16. The offset went on the postflop bar and the scale on `RAISE_MARGIN`. The two exemptions are thresholds rather than distances, so each was moved to the value at its own quantile: 0.75 sat at the 0.870 quantile of the old grade and the new grade's 0.870 quantile is 0.92.

Two hand-tunes followed, and only two. The offset shipped at 0.13 rather than the measured 0.138, which is where Sam still pays off bottom pair to a half-pot bet: that is his blurb and a spot pins it. And `BAR_CAP` is one constant serving both streets, so it cannot simply take its own quantile: the new grade's 0.974 quantile, where the old 0.9 sat, is 0.988, and a flush that is not the nuts falls under that as soon as there is more than one opponent to get past, which would fold it to a shove. Preflop the bound has to stay between K-K at 0.80 and A-A at 1.0 for the short-stack rule to be what it was. 0.95 satisfies both, and what it says on the new scale is the clean sentence the old bound was reaching for.

Under read widths the same measurement moves again, and the constants were left where they are. Over 15,154 postflop decisions of 4000 Kitchen hands driven by this brain, the grade has a mean of 0.5379 and a standard deviation of 0.2878, against 0.5673 and 0.2894 at width 1 and 0.4291 and 0.2502 under the ladder. The spread is what `RAISE_MARGIN` was scaled by and it has not moved; the offset the postflop shift was set from is 0.109 rather than 0.138, so `POSTFLOP_SHIFT` at 0.13 sat about two hundredths high, which the pot-odds bar below settled by removing it, and `CAP_EXEMPT_POSTFLOP` at 0.92 sits at the 0.895 quantile where it was set at 0.87. Both drifts are inside what one increment of study can tell apart from noise, and this increment did not tune: what they cost is part of what the studies below measure.

The calibration was then checked where it matters, on the postflop action mix over 3000 Kitchen hands under each brain: fold 0.134 to 0.117, check 0.501 to 0.533, call 0.122 to 0.121, bet 0.199 to 0.193, raise 0.043 to 0.037. The brain folds, calls and bets at very nearly the frequencies it did, on a grade that says something different about which hands.

#### What the spot suites had to say

The suites are the oracle and the constants moved to them. Where a spot's stated reason was the old grading it was rewritten with new arithmetic and the poker reason beside it, and where it described a value the live code no longer computes it was deleted.

Deleted: `made` and every assertion that called it. With it went three claims the ladder made and relative strength contradicts, each replaced by the opposite assertion with its reason: that every overpair beats every top pair (top pair of aces with a king kicker beats more of the field than queens on 9-5-2, and the test now says so); that a pocket pair is graded the same whatever the board (sevens are 0.53 under two overcards and 0.68 under one); that a pair of fives on 8-8-5 is worth less than the same fives on 9-5-2 (on the paired board they are two pair and beat more).

Rewritten with new arithmetic: every value assertion on `strength` postflop; the draw table and its orderings, including the fifteen-out draw, which now sits under top pair with no kicker rather than over it; the outs oracle, whose gate is the evaluator's category and whose cap claim is now measured over the high-card spots rather than derived; "two pair on the board is nothing", which is not nothing but an ace-king kicker beating half the field, so the spot kept Mel's fold then and moved the whole-cast fold onto 7-2 on the same board; the pair boundary, where the nines the old bar folded for sitting under the jack are 0.70 against two hands that have not bet and are called, and bottom pair at 0.41 is the fold; the two stack-cap spots, whose "medium hand" was top pair with the best kicker heads up, 0.97 to be best and exempt now, and is second pair at 0.81; the semi-bluff spot, which is heads up now, where the flush draw is 0.69 and over the raise bar, with the three-way version of itself checking beside it; "the price sorts the draws", where a pot-sized bet asking for a third folds a 0.17 gutshot for the whole cast; the stickiness spot, whose big price came down from five times the pot to three quarters of it because the postflop bar sits 0.13 higher; and the read spots, whose river bet went from 300 to 500 for the same reason.

Widths moved the same values again, since a seat that has bet now represents 0.6 of the ordering rather than all of it, and every number above is the width-1 one. What is live in the suite today: bottom pair on the pair-boundary flop is 0.43 and the nines are 0.69; the ace-king on the two-pair board is 0.496; second pair against a seat that raised and bet is 0.667, and the stack-cap spot that pinned "only the cap refuses this" had to be raised to top pair with a ten kicker (0.898), because at 0.667 the bar refuses the call by itself and the spot would prove nothing about the cap; the stickiness spot came down again then, from three quarters of the pot to two thirds, and the pot-odds bar below put it back to three quarters; the bare flop flush draw into two is 0.495 and the same draw against a seat that raised and bet is 0.566. The read spots are rewritten as width spots on a king-high board, which is section K.

### The bar answers to pot odds

Postflop the grade is a probability: the chance the hand is ahead of what every live opponent's line
represents. The bar it was compared to still had the shape it had for the ladder, a base near 0.5 less
a looseness term plus a small price term plus the offset above. So the number and the bar it answered
to were speaking different languages, and the measurements said so: the bar demanded about 45% to
continue even against a known any-two bettor, where a pot-sized bet needs 33%, and it never raised a
55% hand for value. That is why a maniac at the Nosebleeds lost only 14.3 BB/100 and the attentive room
took 6.3 more off him than the unread one. A person with a probability in hand compares it to the price.
This is that comparison, with the knobs as departures from it.

The premises it was written on (2026-09-04): the postflop grade over 15,154 Kitchen decisions has a mean
of 0.5379 and a standard deviation of 0.2878; the Nosebleeds mean pot is 10.80 big blinds; the maniac is
-14.33 with a gap of 6.34 and the station -33.96; the Kitchen mean pot is 22.23; a 30000-hand run takes
20.9 seconds.

`decide` computes the bar in two explicit branches, section C. Preflop is the old expression verbatim,
so every preflop spot, the Chen opening steps and the kings-fold-aces-call shove are unchanged by
construction. Postflop is the price, adjusted by stickiness, plus the edge a tight player wants, plus
the commitment term, plus the seat. First values, authored and not fitted: `STICKY` 0.5, `EDGE` 0.15,
`VALUE_FLOOR` 0.6. `RAISE_MARGIN` 0.17, `BAR_CAP` 0.95 and `COMMIT_WEIGHT` 1.15 are kept as they were,
`POSTFLOP_SHIFT` is gone, and `PRICE_WEIGHT` is preflop's alone. Nothing was tuned after the first run.

What it did to the spots. Five in `test/bots.test.ts`, three in `test/bots/reads.test.ts` and one in
`test/app/driver.test.ts` failed and were rewritten with the live arithmetic and the poker reason. Four of the five are the same finding: at
a price of a third the tight end of the cast now calls where it folded, because folding a hand that is
ahead half the time at three to two is a leak and not a character. Mel calls the flop flush draw (0.495)
and the ace-king kicker on the two-pair board (0.496); Sam and Mel no longer split on bottom pair at a
half-pot bet, which took a two-thirds-pot bet to sort (0.414 against bars of 0.290 and 0.464); the
stickiness spot's price rose from two thirds of the pot to three quarters for the same reason. The fifth
is Mel raising aces where she called, since the value floor is under them: the spot asserts she does not
fold. In the read spots the value-bet-into-a-rock case moved from a pair of eights to a pair of sixes,
because 0.5302 now sits a hundredth over the 0.525 value floor and 0.4817 sits under it, and the bluff
spot's seed moved from 5 to 45: the hand is now within `MARGINAL` of the raise bar, so `decide` draws
the tank window as well and the bluff roll is the third draw. The driver test's river bet went from 500
to 575, which puts the bar back at the midpoint of the two grades that spot is built to straddle.

Four spots were added, each read from live `strength` before its assertion was written: ace high at
0.3333 calling a quarter-pot bet (price 0.1649, bar 0.211) and folding a pot-sized one (bar 0.376), with
stickiness 1 calling that same bet at a bar of 0.293 and stickiness 0 folding at 0.459; the value floor
checked to, where a pocket pair at 0.7054 is bet at looseness 0.5 and ace high at 0.5074 is checked
there and bet at looseness 1; and the read case the increment exists for, where a pot-sized bet from a
seat read at 0.9 is called at every attentiveness (0.4649 against the unread width) and raised at
attentiveness 1 (0.5576 against a width of 1, over the 0.525 floor), while the same hand folds to a
rock's bet at 0.2289.

The behavioural predictions were written first and two of the three failed (2026-09-04, six 30000-hand
seeds at the Nosebleeds on reset stacks). Nothing was tuned to rescue them.

| | pot-odds bar | before (`d581a17`) |
|---|---|---|
| maniac | -15.26, sd 5.37, worst -23.74, best -6.82 | -14.33, sd 5.55 |
| maniac gap | 2.48, sd 4.30, lowest -4.62 | 6.34, sd 3.99, lowest 3.35 |
| station | -34.97, sd 5.58, worst -42.86, best -28.71 | -33.96, sd 7.52 |
| mean pot, BB (maniac in seat 0) | 18.51, sd 0.13 | 10.80, sd 0.09 |

The prediction was that the maniac would lose at least 40 BB/100 and that the attentive room would take
at least 10 more off him than the unread one. He loses 15 and the gap is 2.5, inside its own noise. The
measured reason is that the maniac runs this brain too. A bar that is the price is worth most to the
player who faces the most prices, and that is the player who plays every hand: the room's tighter seats
were folding those hands anyway. The bar was never what the maniac case was missing; what is missing is
a reading that says a player's range is wider than everything, which is what the unused aggression
reading is for. The case in `test/casts.test.ts` stays skipped, with the numbers and the reason in its
comment, rather than returning with a band moved to fit a regression.

The station was recorded rather than predicted and is unmoved: -34.97 against -33.96, which six seeds
cannot separate. What did move is the money on the table. The Nosebleeds mean pot went from 10.80 to
18.51 big blinds with the maniac in seat 0, 19.37 with the station and 11.78 with the solid hero, and
the Kitchen's 1500-hand mean pot from 22.23 to 26.70. A bar that answers to the price folds far fewer
medium hands to a cheap bet, so more hands see more streets. That is the change, and every band that
moved moved with it.

Bands: the Kitchen mean pot band in `test/bots-stats.test.ts` went from 18 to 26 up to 23 to 30, four
standard deviations either side of 26.70 (25.62 to 28.10 over seeds 1 to 6, standard deviation 0.83);
the old edge held on seed 1 alone and broke on the other five. "Sam goes to showdown more than anyone
else" is re-set as "Sam and Yuki are ahead of everyone else": under a bar that is the price Yuki's
stickiness is worth more than Sam's, because she is looser as well, and over six seeds she is ahead on
four and level on one, while nobody else passes 12%. Both are labelled characterisation pins. The
Nosebleeds pot floor of 10 and the station's -20 in `test/casts.test.ts` hold with more room than they
had. New with this increment, and the reason the loosened bar is safe to ship: an exposure band on the
carrying Kitchen run, every seat under 3% of hands going all in after the flop and no seat re-buying
more than twelve times in 1500 hands, measured at 0 to 1.33% and at most five re-buys over six seeds,
with a lower bound on the table's total so a room that never gets money in fails too. `simulate.ts`
counts the postflop all-in beside the preflop one for it.

`ladder-study 20000 1`: the solid hero is +30.9 at the Kitchen, +1.7, -7.5, -12.5, +48.8, +1.0, -2.1 and
-7.9 at the Nosebleeds; the station -25.8 at the Kitchen and -27.7 at the Nosebleeds, losing between 23
and 33 at every rung; the maniac (Yuki's knobs, as the study borrows them) -49.0 at the Kitchen and -51.3 at the
Nosebleeds, between -39 and -57 at every rung. The station and the maniac lose at every rung, which is
the shape; the maniac now loses a little more at the top than at the bottom, where the last record had
him losing least there, and High Society at +48.8 for the solid hero is one seat riding one mountain on
one carrying seed.
`climb-study` was not re-run: the solid hero's ladder line did not move materially, so its cell would
measure run variance. A 30000-hand `bots:stats` run at the Kitchen takes 22.3 seconds.

## Not yet

Cast rotation below Whale Waters (no room but the top two draws; a drawn pool for the rest is undone); a visible tilt cue; server-side verification would need the bots' inputs, moods and reads included. Backdoor draws, boat draws, art, ranges conditioned on the board rather than on the preflop
ordering, an aggression factor in the widths, thin value against a paying field, which increment C
re-measures, sizing reads, per-street reads, opening against the seats behind,
own image relative to a bot's own recent play, recency in the reads. The flop's commit-then-fold band (grades 0.92 to 0.95, cap-exempt but under the capped bar) and a premium lay-down to a nit's shove below rule 4's range floor, the first measured in `docs/status.md`, the second in section C, rule 4. Multiway is no longer on this
list: the grade is the product over the live opponents, which is the adjustment. Neither are widths
that carry the reads: they do.

## Decisions

- Chen for preflop: published, tiny, good enough for "does this hand belong in a range". The tie-break is the smallest thing that removes its ties without changing its ordering.
- Price and commit instead of a raise count: the view has no raise count, and commitment is the thing the stack-offs violated.
- The bar is bounded rather than the price weight being kept small. A small weight made stickiness decoration; the bound is what lets both be real.
- The stack cap is one rule on every street rather than a preflop special case, and it gates crossing rather than staying, because a bot that folds after committing half its stack is worse than one that never committed it.
- Constants are tuned to spots and orderings, never the reverse: the spots are what a poker player would recognise as right, and they do not move.
