import { bluffScaleOf, decide, strength } from "../../src/bots/decide";
import type { Profile } from "../../src/bots/profile";
import { aggressionOf, emptyRead, foldToPressureOf, observe, POPULATION_VPIP, PRIOR_AGGRESSION, PRIOR_FOLD, type Read, type Reads, vpipOf } from "../../src/bots/reads";
import { dealHand } from "../../src/reducer";
import { seededRng } from "../../src/rng";
import { isLegal } from "../../src/rules";
import type { HandState } from "../../src/types";
import { playerView } from "../../src/view";
import { play, rig, start } from "../helpers";

/**
 * The reads. `observe` is checked against hands the reducer really dealt, entries counted by hand and
 * decisions by action; every reading against arithmetic written out here, which is the oracle the
 * code answers to. The brain's own spots are hand-authored, and every width and every bar they turn
 * on is written out in a comment as the arithmetic it came from, so a spot that stopped meaning what
 * it says fails rather than drifts.
 */

const holes = ["Ah Kh", "Qc Qd", "7s 2c"];
/** Three handed, button on seat 0: seat 1 is the small blind, seat 2 the big blind, seat 0 acts first. */
const dealt = () => start([15_000, 15_000, 15_000], holes);

const LOOSE: Reads = { p1: { ...emptyRead(), dealt: 72, voluntary: 72 }, p2: { ...emptyRead(), dealt: 72, voluntary: 72 } };
const TIGHT: Reads = { p1: { ...emptyRead(), dealt: 60, voluntary: 0 }, p2: { ...emptyRead(), dealt: 60, voluntary: 0 } };

test("a blind that folded is dealt in and not voluntary; a caller and a raiser both are", () => {
  // the call and the big blind's check are decisions; seat 1's fold is not one, so it is acted 0.
  // Only the raise below is aggressive.
  const called = play(dealt(), "c", "f", "x");
  expect(observe({}, called)).toEqual({
    p0: { dealt: 1, voluntary: 1, acted: 1, aggressive: 0, pressured: 0, folded: 0 },
    p1: { dealt: 1, voluntary: 0, acted: 0, aggressive: 0, pressured: 0, folded: 0 },
    p2: { dealt: 1, voluntary: 0, acted: 1, aggressive: 0, pressured: 0, folded: 0 },
  });

  // nobody is under pressure in a limped pot: the blinds are not a bet, so neither fold above counts.
  // Against the raise both blinds are, and both give up: one pressured decision each and a fold in it,
  // and neither fold is a decision they acted on, so the raiser is the only seat with one.
  const raised = play(dealt(), "r300", "f", "f");
  expect(observe({}, raised)).toEqual({
    p0: { dealt: 1, voluntary: 1, acted: 1, aggressive: 1, pressured: 0, folded: 0 },
    p1: { dealt: 1, voluntary: 0, acted: 0, aggressive: 0, pressured: 1, folded: 1 },
    p2: { dealt: 1, voluntary: 0, acted: 0, aggressive: 0, pressured: 1, folded: 1 },
  });
});

/**
 * Button on seat 2, so seat 0 is the small blind and acts first after the flop as well as being the
 * one who raises: seat 0 raises and leads two streets, seat 1 calls twice and folds the turn, seat 2
 * folds preflop. The blinds seats 0 and 1 posted are not decisions, so neither is counted here, and
 * neither are the two folds: seat 0 is 3 of 3 (the raise, the flop bet, the turn bet), seat 1 is 2 of
 * 0 (its two calls, with the turn fold left out) and seat 2, whose only action was a fold, is 0 of 0.
 */
test("decisions are counted on every street, and only bets and raises are aggressive", () => {
  const hand = play(start([15_000, 15_000, 15_000], holes, "9s 4c 2d 7h 3s", 2), "f", "r300", "c", "b400", "c", "b900", "f");
  expect(observe({}, hand)).toEqual({
    p0: { dealt: 1, voluntary: 1, acted: 3, aggressive: 3, pressured: 0, folded: 0 },
    p1: { dealt: 1, voluntary: 1, acted: 2, aggressive: 0, pressured: 3, folded: 1 },
    p2: { dealt: 1, voluntary: 0, acted: 0, aggressive: 0, pressured: 0, folded: 0 },
  });
});

test("the big blind that checked its option and bet the flop is dealt in and not voluntary", () => {
  // seat 1 folds its small blind, seat 2 checks the option and then leads the flop
  const bet = play(dealt(), "c", "f", "x", "b300");
  expect(bet.board.length).toBe(3);
  // the check is a decision and not an aggressive one; the bet is both
  expect(observe({}, bet).p2).toEqual({ dealt: 1, voluntary: 0, acted: 2, aggressive: 1, pressured: 0, folded: 0 });
});

/**
 * The aggressor `observe` tracks, read through the only thing it decides: which decisions were taken
 * with somebody else's bet standing. These four spots were the view's own until `PlayerView.aggressor`
 * was deleted for want of a consumer; the tracker they now cover is the live one.
 */
test("the aggressor observe tracks is the last bet or raise on the street, cleared by each street", () => {
  const pressure = (hand: HandState) => Object.values(observe({}, hand)).map((r) => r.pressured);

  // an unopened pot: two folds and nobody was ever under pressure, since the blinds are not a bet
  expect(pressure(play(dealt(), "f", "f"))).toEqual([0, 0, 0]);
  // and a limped one: a call and a check are not a bet either
  expect(pressure(play(dealt(), "c", "c", "x", "x", "x", "x"))).toEqual([0, 0, 0]);

  // a bet and then folds to it: seat 1 checks the flop, seat 2 bets it and the other two give it up.
  // The two who gave it up are the ones pressured and each fold is a fold to pressure; the bettor is
  // under nobody's bet.
  const bet = play(dealt(), "c", "c", "x", "x", "b300", "f", "f");
  expect(bet.board.length).toBe(3);
  expect(pressure(bet)).toEqual([1, 1, 0]);
  expect(Object.values(observe({}, bet)).map((r) => r.folded)).toEqual([1, 1, 0]);

  // a new street clears it: seat 2 bets the flop, seat 0 calls and seat 1 folds, and the turn is
  // checked through. An aggressor that survived the street would make seat 0's turn check a second
  // pressured decision.
  const turn = play(dealt(), "c", "c", "x", "x", "b300", "c", "f", "x", "x");
  expect(turn.board.length).toBe(5); // the two checks close the turn, so the river is already out
  expect(pressure(turn)).toEqual([1, 1, 0]);

  // and a preflop raiser is not the flop's aggressor: the raise pressures the two calls that answer
  // it, and the flop is checked through by all three under nobody
  const raised = play(dealt(), "r300", "c", "c", "x", "x", "x");
  expect(raised.board.length).toBe(4); // three checks close the flop, so the turn is already out
  expect(pressure(raised)).toEqual([0, 1, 1]);
});

test("a seat that called and then raised preflop counts once", () => {
  const s = play(dealt(), "c", "r400", "c", "r1200", "f", "f");
  // the raise back is taken with seat 1's raise standing, so it is a pressured decision and not a fold
  expect(observe({}, s).p0).toEqual({ dealt: 1, voluntary: 1, acted: 2, aggressive: 1, pressured: 1, folded: 0 });
});

test("hands accumulate, and the reads handed in are never mutated", () => {
  const first: Reads = observe({}, play(dealt(), "c", "f", "x"));
  const snapshot = structuredClone(first);
  const second = observe(first, play(dealt(), "f", "f"));

  // the second hand is two folds and ends before the big blind ever acts, so it adds no decision to
  // anyone: what is left is the first hand's call and check, one each to seats 0 and 2
  expect(second).toEqual({
    p0: { dealt: 2, voluntary: 1, acted: 1, aggressive: 0, pressured: 0, folded: 0 },
    p1: { dealt: 2, voluntary: 0, acted: 0, aggressive: 0, pressured: 0, folded: 0 },
    p2: { dealt: 2, voluntary: 0, acted: 1, aggressive: 0, pressured: 0, folded: 0 },
  });
  expect(first).toEqual(snapshot);
  expect(second).not.toBe(first);
});

test("a hand that never started is refused, as afterHand refuses one", () => {
  expect(() => observe({}, { events: [] } as unknown as HandState)).toThrow(/hand that started/);
});

test("only the seats and the action are read: the cards, the deck and the showdown are not", () => {
  const line = ["c", "c", "x", "x", "x", "x", "x", "x", "x", "x", "x", "x"];
  const one = play(start([15_000, 15_000, 15_000], ["Ah Kh", "Qc Qd", "7s 2c"], "2h 5d 9c Ts Jd"), ...line);
  const two = play(start([15_000, 15_000, 15_000], ["3h 4h", "8c 8d", "6s 6c"], "Ac Kd Qh Jh Th"), ...line);

  expect(one.street).toBe("complete");
  expect(two.street).toBe("complete");
  expect(one.events).not.toEqual(two.events);
  expect(observe({}, one)).toEqual(observe({}, two));
});

test("vpipOf shrinks a read toward the prior, and a player never seen is the prior", () => {
  expect(vpipOf({}, "nobody")).toBe(POPULATION_VPIP);
  expect(vpipOf({}, "nobody")).toBe(0.3);
  // (0.3 * 12 + 12) / (12 + 12) = 15.6 / 24
  expect(vpipOf({ a: { ...emptyRead(), dealt: 12, voluntary: 12 } }, "a")).toBeCloseTo(0.65, 10);
  // (3.6 + 120) / 132 = 123.6 / 132
  expect(vpipOf({ a: { ...emptyRead(), dealt: 120, voluntary: 120 } }, "a")).toBeCloseTo(0.93636, 4);
  // 3.6 / 32
  expect(vpipOf({ a: { ...emptyRead(), dealt: 20, voluntary: 0 } }, "a")).toBeCloseTo(0.1125, 10);
  // the three the brain's spots rely on being exact
  expect(vpipOf(LOOSE, "p1")).toBeCloseTo(0.9, 10);
  expect(vpipOf(TIGHT, "p1")).toBeCloseTo(0.05, 10);
  // (3.6 + 14) / 32 = 17.6 / 32
  expect(vpipOf({ a: { ...emptyRead(), dealt: 20, voluntary: 14 } }, "a")).toBeCloseTo(0.55, 10);
});

test("aggressionOf shrinks over decisions, and a player never seen is the prior", () => {
  expect(aggressionOf({}, "nobody")).toBe(PRIOR_AGGRESSION);
  expect(aggressionOf({}, "nobody")).toBe(0.5);
  // a seat seen but never given a decision is the prior exactly: 6 / 12
  expect(aggressionOf({ a: emptyRead() }, "a")).toBeCloseTo(0.5, 10);
  // (6 + 12) / 24 = 18 / 24
  expect(aggressionOf({ a: { ...emptyRead(), acted: 12, aggressive: 12 } }, "a")).toBeCloseTo(0.75, 10);
  // the three the brain's spots rely on being exact: 48 of 48, 0 of 108, 0 of 8
  expect(aggressionOf({ a: { ...emptyRead(), acted: 48, aggressive: 48 } }, "a")).toBeCloseTo(0.9, 10);
  expect(aggressionOf({ a: { ...emptyRead(), acted: 108, aggressive: 0 } }, "a")).toBeCloseTo(0.05, 10);
  expect(aggressionOf({ a: { ...emptyRead(), acted: 8, aggressive: 0 } }, "a")).toBeCloseTo(0.3, 10);
});

test("an inherited name is nobody to either reading, and a player like any other to observe", () => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    expect(vpipOf({}, name)).toBe(POPULATION_VPIP);
    expect(vpipOf(LOOSE, name)).toBe(POPULATION_VPIP);
    expect(aggressionOf({}, name)).toBe(PRIOR_AGGRESSION);
    expect(aggressionOf(LOOSE, name)).toBe(PRIOR_AGGRESSION);
  }

  // a seat really called "__proto__" is recorded under that key like anyone else, and read back as
  // its own record rather than as the prior a name nobody owns reads as
  const odd = dealHand(
    {
      smallBlind: 50,
      bigBlind: 100,
      button: 0,
      seats: [
        { playerId: "__proto__", stack: 15_000 },
        { playerId: "toString", stack: 15_000 },
        { playerId: "constructor", stack: 15_000 },
      ],
    },
    rig(holes),
  );
  const reads = observe(observe({}, play(odd, "c", "f", "x")), play(odd, "f", "f"));
  for (const name of ["__proto__", "toString", "constructor"]) expect(Object.hasOwn(reads, name)).toBe(true);
  expect(reads["__proto__"]).toEqual({ dealt: 2, voluntary: 1, acted: 1, aggressive: 0, pressured: 0, folded: 0 });
  // (3.6 + 1) / 14
  expect(vpipOf(reads, "__proto__")).toBeCloseTo(4.6 / 14, 10);
});

const bot = (attentiveness: number, looseness = 0.5, aggression = 0): Profile =>
  ({ id: "b", looseness, aggression, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness, whim: 0 });

/**
 * The three read levels the spots are built from, chosen so the shrunk vpip is exact: 72 of 72 is 0.9,
 * 0 of 60 is 0.05, 14 of 20 is 0.55 and 6 of 20 is the population prior 0.3 exactly.
 *
 * A read no longer moves the bar. It sets how wide a range each live opponent's line represents, one
 * width per seat, and the bot's hand is graded against those: `widthOf(bets, vpipOf(seat), attentiveness)`
 * is `NARROW ^ bets` scaled by `read / POPULATION_VPIP`, clamped into `[MIN_WIDTH, 1]`. So the
 * comparison point is the population and not the table's own mean, and only the seat being graded
 * against matters, not the room around it. The bluff scale keeps the table-mean form, because a bluff
 * is aimed at a field and not at a range.
 */
const HIGH: Read = { ...emptyRead(), dealt: 72, voluntary: 72 };
const LOW: Read = { ...emptyRead(), dealt: 60, voluntary: 0 };
const MID: Read = { ...emptyRead(), dealt: 20, voluntary: 14 };
/** (0.3 * 12 + 6) / 32 = 9.6 / 32 = 0.3: a seat that reads as the population exactly. */
const PRIOR: Read = { ...emptyRead(), dealt: 20, voluntary: 6 };
const table = (p0: Read, p1: Read, p2: Read): Reads => ({ p0, p1, p2 });

/** Seat 2 is the bettor in every postflop spot below, so it is the seat whose read is the width. */
const LOOSE_BETS_2 = table(MID, LOW, HIGH);
const TIGHT_BETS_2 = table(MID, HIGH, LOW);
const PRIOR_BETS_2 = table(MID, HIGH, PRIOR);
/** The same two with the read on seat 0, for the preflop spots. */
const LOOSE_BETS_0 = table(HIGH, MID, LOW);
const TIGHT_BETS_0 = table(LOW, MID, HIGH);
const EVERY_READ = [{}, LOOSE, TIGHT, LOOSE_BETS_2, TIGHT_BETS_2, PRIOR_BETS_2, LOOSE_BETS_0, TIGHT_BETS_0];

/**
 * Seat 0 on the river, heads up against seat 2, which is first to act postflop with the button on
 * seat 1. Seat 1 folds preflop. At the default 2300 chip stacks and 500 chip bet, looseness 0.5 and
 * stickiness 0.5: the pot is 200 and the bet 500, so the price is 500 / 1200 = 0.41667, and the bar,
 * with no commitment term left on the river to protect streets that are already over, is
 * 0.41667 * 0.75 + 0.15 * 0.5 = 0.3875 whatever the read, since nothing a read says moves it any more:
 * the read is on the other side of the comparison, inside the hand's grade. The river bar tops out
 * around 0.45 as the bet grows without bound (the price alone caps at 0.5), so a spot that needs a
 * fold to flip to a call, or the reverse, sizes its own bet, and sometimes its own stack, to put that
 * bar where the two grades below straddle it; the arithmetic for each is in its own test.
 *
 * The board is king high on purpose. Seat 2 has made one bet, so its width is `NARROW ^ 1` = 0.6
 * scaled by its read: 0.6 * (0.9 / 0.3) clamps to 1 for a seat that plays everything, and
 * 0.6 * (0.05 / 0.3) = 0.1 for a rock. On a king-high board that is the whole difference between a
 * range that is mostly air and one that holds a king or an overpair almost every time.
 */
const KING_HIGH = "Kd 9s 4c 2h 3s";
const river = (hole: string, board = KING_HIGH, bet = 500, stack = 2_300) =>
  play(
    start([stack, stack, stack], [hole, "Ah Kh", "Qc Jd"], board, 1),
    "f", "c", "x", "x", "x", "x", "x", "b" + bet,
  );

/**
 * The same spot, but seat 0 (the hero) raises preflop to `raiseTo` instead of checking its option, so
 * seat 2 calls a raise rather than limping: the preflop pot grows from 200 to `2 * raiseTo` without
 * adding to seat 2's own bet count, which is still the one river bet, so its width is still
 * `NARROW ^ 1` = 0.6. A bigger preflop pot buys a lower price, and so a lower bar, at the same minimum
 * bet than the plain spot can reach: without it, the river bar's floor (about 0.2625, at the 100 chip
 * minimum bet into a 200 chip pot) sits above every hand that folds unread and calls read wide.
 */
const riverRaised = (hole: string, bet: number, board = KING_HIGH, raiseTo = 400, stack = 2_300) =>
  play(
    start([stack, stack, stack], [hole, "Ah Kh", "Qc Jd"], board, 1),
    "f", "c", "r" + raiseTo, "c", "x", "x", "x", "x", "b" + bet,
  );

const acts = (state: HandState, profile: Profile, reads: Reads = {}) =>
  decide(profile, playerView(state, state.toAct), seededRng(7), reads).action.type;

test("a bet from a seat that plays everything is paid off, and the same bet from a rock is not", () => {
  // Queen-eight, unpaired on this king-high board (it plays the board's king with scattered kickers).
  // Seat 0 raises preflop to 400 and seat 2 calls, so the preflop pot is 800; seat 2's river bet of 322
  // prices at 322 / 1444 = 0.2230 and the bar is 0.2230 * 0.75 + 0.075 = 0.2422. With no read on that
  // seat its one bet represents the top 60% of hands and queen-eight beats only 0.2373 of it, a fold.
  // Read at 0.9 the same bet represents everything, since 0.6 * 3 clamps to 1, and against every hand
  // there is queen-eight beats 0.2470 of it, just enough to call.
  const second = riverRaised("8c Qh", 322);
  expect(acts(second, bot(0))).toBe("fold");
  expect(acts(second, bot(1), LOOSE_BETS_2)).toBe("call");

  // Pocket fives, an underpair to the king, on the plain spot with a bigger river bet: 1500 into the
  // 200 chip pot prices at 1500 / 3200 = 0.46875 and the bar is 0.46875 * 0.75 + 0.075 = 0.42656. With
  // no read the fives beat 0.5660 of the unread top 60% and call. Read at 0.05 the bettor's width is
  // 0.6 * (0.05 / 0.3) = 0.1, the top tenth of hands, which on this board is a king, an ace-high
  // holding or an overpair nearly every time: the fives beat 0.4211 of it and fold.
  const tens = river("5c 5h", KING_HIGH, 1_500);
  expect(acts(tens, bot(0))).toBe("call");
  expect(acts(tens, bot(1), TIGHT_BETS_2)).toBe("fold");
});

/**
 * Seat 0 heads up against seat 2 on a king-high flop, 150 big blinds deep, facing a pot-sized bet of
 * 200 into 200. The price is 200 / 600 = 0.3333, so at looseness 0.5 and stickiness 0.5 the bar is
 * 0.3333 * 0.75 + 0.15 * 0.5 + 1.15 * (200 / 14900) = 0.3404 and the raise bar is the value floor,
 * 0.6 - 0.15 * 0.5 = 0.525, which is above bar plus the margin. Seat 2 has bet once, so it represents
 * `NARROW ^ 1` = 0.6 of the ordering scaled by its read: 1 for a seat at 0.9, since 0.6 * 3 clamps,
 * and 0.1 for one at 0.05.
 */
const potBet = (hole: string) =>
  play(start([15_000, 15_000, 15_000], [hole, "Ah Kh", "8c 7d"], "Ks 9h 2c", 1), "f", "c", "x", "b200");

test("a known any-two bettor is paid off at the price and raised for value; a rock is folded to", () => {
  // Queen high with a gutshot beats 0.4649 of the top 60% an unread bet represents, which clears the
  // 0.3404 bar: at the price the room is offering, that is a call whatever the bot's attention. Read
  // at 0.9 the same bet represents every hand there is, the hand beats 0.5576 of it, and that clears
  // the value floor as well: a player who bets every hand is raised by a hand that is only ahead of
  // him five times in nine. Nothing about the maniac's own price changes; what changes is the range.
  const spot = potBet("Qc Jd");
  expect(strength(bot(1), playerView(spot, 0), LOOSE_BETS_2)).toBeCloseTo(0.5576, 4);
  expect(strength(bot(0), playerView(spot, 0), {})).toBeCloseTo(0.4649, 4);
  for (const attentiveness of [0, 0.5, 1]) expect(acts(spot, bot(attentiveness), LOOSE_BETS_2)).toBe("call");
  expect(acts(spot, bot(1, 0.5, 1), LOOSE_BETS_2)).toBe("raise");

  // and the same hand against a rock's one bet, which on this board is a king or an overpair most of
  // the time: 0.2289, under the bar, and the price is no reason to pay a range it is behind.
  expect(strength(bot(1), playerView(spot, 0), TIGHT_BETS_2)).toBeCloseTo(0.2289, 4);
  expect(acts(spot, bot(1), TIGHT_BETS_2)).toBe("fold");
});

test("what a narrow range is worth is the board's answer, not the read's", () => {
  // Ace-queen, unpaired, at 7500 chip stacks with a 7400 chip river shove (all but the blind): the
  // price is 7400 / (200 + 14800) = 0.49333 and the bar is 0.49333 * 0.75 + 0.075 = 0.445, close to
  // the river bar's ceiling. On the king-high board the top tenth of hands the rock represents is a
  // king or an overpair nearly every time, and ace-queen beats only 0.3352 of it; unread, against the
  // wider top 60%, it beats 0.4313, also under the bar, so it folds either way. On a nine-high board
  // the same top tenth is mostly the same big cards, which missed this board as often as ace-queen
  // did: the rock's range is worth 0.5000 there, a call, where against the unread bettor's top 60%
  // ace-queen beats 0.4412 and folds. A bar the read shifted moved both boards the same way; this is
  // what grading against a range instead can say.
  const low = "9s 4c 2d 7h 3s";
  expect(acts(river("Qh Ac", KING_HIGH, 7_400, 7_500), bot(0))).toBe("fold");
  expect(acts(river("Qh Ac", KING_HIGH, 7_400, 7_500), bot(1), TIGHT_BETS_2)).toBe("fold");
  expect(acts(river("Qh Ac", low, 7_400, 7_500), bot(0))).toBe("fold");
  expect(acts(river("Qh Ac", low, 7_400, 7_500), bot(1), TIGHT_BETS_2)).toBe("call");
});

test("attentiveness is a dial and not a switch: the same read half-taken decides the other way", () => {
  // The same rock and the same pocket fives, on the 1500 chip river bet above, whose bar is 0.42656.
  // At attentiveness 1 the width is 0.6 * (0.05 / 0.3) = 0.1 and the fives grade 0.4211, under the bar;
  // at 0.5 the looseness factor is 1 + 0.5 * (1/6 - 1) = 7/12, the width is 0.6 * 7/12 = 0.35, and
  // against the top third of hands the fives grade 0.5130 and call. Anything that took the read whole
  // once attentiveness left 0 would fold at both.
  const tens = river("5c 5h", KING_HIGH, 1_500);
  expect(acts(tens, bot(0.5), TIGHT_BETS_2)).toBe("call");
  expect(acts(tens, bot(1), TIGHT_BETS_2)).toBe("fold");
});

test("a seat reading as the population is no evidence, and attentiveness 0 reads nobody", () => {
  const tens = river("Tc Td");
  const baseline = decide(bot(0), playerView(tens, 0), seededRng(7), {});
  expect(baseline.action.type).toBe("call");
  // a bettor at exactly 0.3 scales its width by 1, so the count of bets is the whole line
  for (const attentiveness of [0, 0.5, 1]) {
    expect(decide(bot(attentiveness), playerView(tens, 0), seededRng(7), PRIOR_BETS_2)).toEqual(baseline);
  }
  // and a bot that reads nobody grades the same hand the same way whatever the record says
  for (const reads of EVERY_READ) {
    expect(decide(bot(0), playerView(tens, 0), seededRng(7), reads)).toEqual(baseline);
  }
});

test("the width is the seat's own read and not the room's: a table that all plays alike is still read", () => {
  // Under the bar shift a bettor who read like the table was no evidence at all, whatever level the
  // room played at. A width has no such cancellation: the comparison point is the population prior, so
  // a room where everybody plays 90% of hands is a room of wide ranges, and the queen-eight that
  // folded to an unread bet (see the first test above: bar 0.2422, unread 0.2373) calls every seat in
  // it.
  const second = riverRaised("8c Qh", 322);
  expect(acts(second, bot(0))).toBe("fold");
  expect(acts(second, bot(1), table(HIGH, HIGH, HIGH))).toBe("call");
  expect(acts(second, bot(1), table(LOW, LOW, LOW))).toBe("fold");
});

test("a seat that has not bet is read too: its range is what it plays, not everything", () => {
  // Seat 0 on the flop, checked to by seat 2 after seat 1 folded preflop, with the aggression to bet
  // anything over its raise bar. Nothing is faced, so the price is 0, the bar is inert at
  // 0.15 * (1 - 0.5) = 0.075 and the raise bar is the value floor, 0.6 - 0.15 * 0.5 = 0.525. Seat 2
  // has made no bet, so its width is 1 scaled by its read: 1 for anyone at the population or above,
  // and 1 * (0.05 / 0.3) = 0.167 for the rock. A pair of sixes beats 0.7220 of every hand there is
  // and is bet for value; against the sixth of hands a rock plays, which on a king-high board is a
  // king or a bigger pair most of the time, it beats 0.4817 and checks. The old form read only the
  // seat that had bet, so a street checked to the bot was read as nothing at all.
  const flop = play(start([2_300, 2_300, 2_300], ["6c 6h", "Ah Kh", "Qc Jd"], "Kd 9s 4c", 1), "f", "c", "x", "x");
  expect(flop.toAct).toBe(0);
  expect(flop.currentBet).toBe(0);
  expect(acts(flop, bot(1, 0.5, 1))).toBe("bet");
  expect(acts(flop, bot(1, 0.5, 1), TIGHT_BETS_2)).toBe("check");
});

/**
 * Seat 1, the small blind, facing a raise to 300 from seat 0 at 2300 chip stacks. Preflop there is no
 * board and so no range to be relative to: the grade is Chen and nothing in the bar reads anyone, so
 * every preflop decision is read-free by construction now rather than by a gate on the aggressor. The
 * preflop bands in `test/bots-stats.test.ts` rest on that.
 */
const facingRaise = () => play(start([2_300, 2_300, 2_300], ["Ah Ad", "Kh Jd", "7s 2c"], "", 0), "r300");

test("preflop no record reaches the decision, opened, limped or raised", () => {
  const limped = play(start([2_300, 2_300, 2_300], ["Ah Ad", "Kh Jd", "7s 2c"], "", 0), "c");
  for (const state of [facingRaise(), limped, play(dealt(), "r300")]) {
    const v = playerView(state, state.toAct);
    const baseline = decide(bot(0), v, seededRng(7), {});
    for (const reads of EVERY_READ) {
      for (const attentiveness of [0, 0.5, 1]) {
        expect(decide(bot(attentiveness), v, seededRng(7), reads)).toEqual(baseline);
      }
    }
  }
});

test("an all-in opponent is read like anyone else, and the bar stays bounded", () => {
  const shoved = play(
    start([2_300, 2_300, 2_300], ["As Ks", "Ah Kh", "Qc Jd"], "9s 4s 2d 7h 3s", 1),
    "f", "c", "x", "x", "x", "x", "x", "b2200",
  );
  expect(shoved.seats[2]?.status).toBe("allIn");

  // The price is 2200 / (2400 + 2200) = 0.478261 and the river bar, with no commitment term left to
  // inflate it and no street left for the stack cap to protect, is
  // 0.478261 * 0.75 + 0.075 = 0.433696: the bar stays bounded well under 1 on its own, the price alone
  // capping it near 0.45. The nut flush beats every combo the board leaves at every width, so it
  // grades 1 whatever the shover is read as, clearing that bar by itself.
  expect(acts(shoved, bot(1), LOOSE_BETS_2)).toBe("call");
  expect(strength(bot(1), playerView(shoved, 0), LOOSE_BETS_2)).toBe(1);
  expect(strength(bot(1), playerView(shoved, 0), TIGHT_BETS_2)).toBe(1);

  // and a bounded bar is still a bar: ace-king, unpaired and unimproved on this board, is 0.3439
  // against the widest range a shove can represent, under the 0.433696 bar, and folds it
  const kingAce = play(
    start([2_300, 2_300, 2_300], ["Kc As", "Ah Kh", "Qc Jd"], "9s 4s 2d 7h 3s", 1),
    "f", "c", "x", "x", "x", "x", "x", "b2200",
  );
  const d = decide(bot(1), playerView(kingAce, 0), seededRng(7), LOOSE_BETS_2);
  expect(d.action.type).toBe("fold");
  expect(Number.isFinite(d.thinkMs)).toBe(true);

  // The one number that says the all-in seat is graded against rather than dropped. Seat 1 folded, so
  // the shover is the only opponent left: read at 0.05 its one bet is a width of
  // 0.6 * (0.05 / 0.3) = 0.1 and ace-king beats 0.5606 of that tenth. Drop it and there is nobody to
  // beat, which grades against one random hand at 0.3439, the same number the loose read gives when
  // the seat is counted (0.6 * 3 clamps to a width of 1). So the loose read cannot tell counting from
  // dropping and this one can.
  expect(strength(bot(1), playerView(kingAce, 0), TIGHT_BETS_2)).toBeCloseTo(0.5606, 4);
  expect(strength(bot(1), playerView(kingAce, 0), LOOSE_BETS_2)).toBeCloseTo(0.3439, 4);
});

test("every extreme of looseness, attentiveness and the read still decides legally", () => {
  const spots = [river("8c 8h"), facingRaise(), play(dealt(), "r300"), play(dealt(), "c", "c", "x", "b300")];
  for (const state of spots) {
    const v = playerView(state, state.toAct);
    for (const looseness of [0, 1]) {
      for (const attentiveness of [0, 1]) {
        for (const reads of EVERY_READ) {
          const d = decide(bot(attentiveness, looseness), v, seededRng(11), reads);
          expect(isLegal(v.legal, d.action)).toBe(true);
          expect(Number.isInteger(d.thinkMs) && d.thinkMs >= 0).toBe(true);
          expect(Number.isFinite(strength(bot(attentiveness), v, reads))).toBe(true);
        }
      }
    }
  }
});

/**
 * Seat 0 on the flop, checked to by seat 2 after seat 1 folded preflop, so there is one live opponent
 * and `canBluff` is open. K-Q on 9-4-2 rainbow has not paired and draws to nothing, 0.4704, under the
 * value floor of 0.6 - 0.15 * 0.5 = 0.525 that is the raise bar with nothing to call, and there is no
 * bet to answer, so the bar and the read on it are out of the picture and the only thing deciding is
 * the bluff roll. `decide` draws three times here: the think time, the tank window (the hand is
 * within `MARGINAL` of the raise bar, and `rng.int(0)` at pace 0 still costs a draw), and then the
 * bluff. Seed 45's third draw is 0.786677: at `bluff` 0.7 that roll refuses the bluff on its own,
 * clears 0.7 * 1.333333 = 0.933333 when the live field reads as folders, and stays refused at
 * 0.7 * 0.533333 = 0.373333 when it reads as callers. Both directions decide the spot.
 */
const checkedTo = () =>
  play(start([2_300, 2_300, 2_300], ["Kc Qd", "Ah Kh", "Jc Td"], "9s 4c 2d", 1), "f", "c", "x", "x");

const bluffer = (attentiveness: number, bluff = 0.7): Profile =>
  ({ id: "b", looseness: 0.5, aggression: 0, bluff, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness, whim: 0 });

/** The bluff spot's own rng: seed 45, whose third draw is the roll the comment above is written on. */
const bluffs = (state: HandState, profile: Profile, reads: Reads) =>
  decide(profile, playerView(state, 0), seededRng(45), reads).action.type;

/** 24 of 24 folds is (8.4 + 24) / 36 = 0.9, none of 72 is 8.4 / 84 = 0.1, and a seat never pressured is the prior 0.7. */
const FOLDS: Read = { ...emptyRead(), pressured: 24, folded: 24 };
const CALLS: Read = { ...emptyRead(), pressured: 72, folded: 0 };
/** Seat 2 is the live opponent in both. The table mean is (0.7 + 0.1 + 0.9) / 3 = 0.566667 either way. */
const LIVE_FOLDS = table(emptyRead(), CALLS, FOLDS);
const LIVE_CALLS = table(emptyRead(), FOLDS, CALLS);

test("pressured decisions are the ones taken with somebody else's bet standing", () => {
  // seat 2 folds preflop; seat 0 calls the blind, checks the flop with nobody betting, calls seat 1's
  // bet, checks the turn where the aggressor is reset, and folds the bet there
  // seat 0's four decisions are the call, the two checks and the second call; the fold is a pressured
  // spot and not one of them, which is the two denominators being different things
  const hand = play(start([15_000, 15_000, 15_000], holes, "9s 4c 2d 7h 3s", 2), "f", "c", "x", "x", "b300", "c", "x", "b400", "f");
  expect(observe({}, hand)).toEqual({
    p0: { dealt: 1, voluntary: 1, acted: 4, aggressive: 0, pressured: 2, folded: 1 },
    p1: { dealt: 1, voluntary: 0, acted: 3, aggressive: 2, pressured: 0, folded: 0 },
    p2: { dealt: 1, voluntary: 0, acted: 0, aggressive: 0, pressured: 0, folded: 0 },
  });
});

test("foldToPressureOf shrinks over pressured spots, and a player never seen is the prior", () => {
  expect(foldToPressureOf({}, "nobody")).toBe(PRIOR_FOLD);
  expect(foldToPressureOf({}, "nobody")).toBe(0.7);
  // a seat seen but never put to a decision by a bet is the prior exactly: 8.4 / 12
  expect(foldToPressureOf({ a: emptyRead() }, "a")).toBeCloseTo(0.7, 10);
  // (8.4 + 12) / 24
  expect(foldToPressureOf({ a: { ...emptyRead(), pressured: 12, folded: 12 } }, "a")).toBeCloseTo(0.85, 10);
  // the two the bluff spot relies on being exact
  expect(foldToPressureOf({ a: FOLDS }, "a")).toBeCloseTo(0.9, 10);
  expect(foldToPressureOf({ a: CALLS }, "a")).toBeCloseTo(0.1, 10);
  for (const name of ["constructor", "toString", "__proto__"]) {
    expect(foldToPressureOf({}, name)).toBe(PRIOR_FOLD);
    expect(foldToPressureOf(LIVE_FOLDS, name)).toBe(PRIOR_FOLD);
  }
});

test("a field that folds more than the room is bluffed more, and one that calls is bluffed less", () => {
  const spot = checkedTo();
  expect(spot.toAct).toBe(0);
  expect(spot.currentBet).toBe(0);

  expect(bluffs(spot, bluffer(0), LIVE_FOLDS)).toBe("check");
  expect(bluffs(spot, bluffer(1), LIVE_FOLDS)).toBe("bet");
  expect(bluffs(spot, bluffer(1), LIVE_CALLS)).toBe("check");
  // and the read is a multiplier on the bot's own knob, never a bluff of its own
  for (const reads of [LIVE_FOLDS, LIVE_CALLS, {}]) {
    for (const attentiveness of [0, 0.5, 1]) expect(bluffs(spot, bluffer(attentiveness, 0), reads)).toBe("check");
  }
});

test("the bluff read is a dial too: the same field half-noticed leaves the bluff refused", () => {
  // the same folding field and the same 0.786677 roll, with only attentiveness moving. The deviation
  // is 0.9 - 0.566667 = 0.333333, so the scale is 1 + 0.333333 * attentiveness: at 0.4 that is
  // 1.133333 and 0.7 * 1.133333 = 0.793333 clears the roll, at 0.3 it is 1.1 and 0.77 does not.
  // Anything that took the field whole once attentiveness left 0 would bet at both.
  const spot = checkedTo();
  expect(bluffScaleOf(bluffer(0.4), playerView(spot, 0), LIVE_FOLDS)).toBeCloseTo(1 + 0.4 / 3, 10);
  expect(bluffs(spot, bluffer(0.4), LIVE_FOLDS)).toBe("bet");
  expect(bluffScaleOf(bluffer(0.3), playerView(spot, 0), LIVE_FOLDS)).toBeCloseTo(1.1, 10);
  expect(bluffs(spot, bluffer(0.3), LIVE_FOLDS)).toBe("check");
});

test("the bluff scale is a bounded multiplier, and 1 wherever the field reads like the room", () => {
  const view = playerView(checkedTo(), 0);
  expect(bluffScaleOf(bluffer(1), view, {})).toBe(1);
  expect(bluffScaleOf(bluffer(0), view, LIVE_FOLDS)).toBe(1);
  // 1 + 1 * (0.9 - 0.566667) and 1 + 1 * (0.1 - 0.566667), both inside the clamps
  expect(bluffScaleOf(bluffer(1), view, LIVE_FOLDS)).toBeCloseTo(4 / 3, 10);
  expect(bluffScaleOf(bluffer(1), view, LIVE_CALLS)).toBeCloseTo(8 / 15, 10);
  // a live seat a few hundredths off the room moves the scale by its deviation and stays off both
  // clamps: 36 of 48 folds is (8.4 + 36) / 60 = 0.74 against a table mean of (0.7 + 0.7 + 0.74) / 3
  const near: Read = { ...emptyRead(), pressured: 48, folded: 36 };
  const mild = bluffScaleOf(bluffer(1), view, table(emptyRead(), emptyRead(), near));
  expect(mild).toBeGreaterThan(0.5);
  expect(mild).toBeLessThan(1.5);
  expect(mild).toBeCloseTo(1 + (0.74 - 2.14 / 3), 10);
  // the clamps hold against a record no table could produce
  const extreme = { p0: CALLS, p1: CALLS, p2: { ...emptyRead(), pressured: 4_000, folded: 4_000 } };
  expect(bluffScaleOf(bluffer(1), view, extreme)).toBe(1.5);
  const inverted = { p0: FOLDS, p1: FOLDS, p2: { ...emptyRead(), pressured: 4_000, folded: 0 } };
  expect(bluffScaleOf(bluffer(1), view, inverted)).toBe(0.5);
});

test("the scale is finite with no live opponent, and every record leaves it inside the clamps", () => {
  // seat 1 folded and seat 2 shoved the river, so no opponent is active: the branch canBluff closes,
  // and the scale over an empty field is still a number
  const allIn = play(
    start([2_300, 2_300, 2_300], ["Kc Qd", "Ah Kh", "Jc Td"], "9s 4c 2d 7h 3s", 1),
    "f", "c", "x", "x", "x", "x", "x", "b2200",
  );
  expect(allIn.seats[2]?.status).toBe("allIn");
  const view = playerView(allIn, 0);
  expect(view.seats.filter((s) => s.index !== 0 && s.status === "active").length).toBe(0);
  expect(bluffScaleOf(bluffer(1), view, LIVE_FOLDS)).toBe(1);

  for (const state of [checkedTo(), river("8c 8h"), facingRaise(), play(dealt(), "c", "c", "x", "b300")]) {
    const v = playerView(state, state.toAct);
    for (const reads of [...EVERY_READ, LIVE_FOLDS, LIVE_CALLS]) {
      for (const attentiveness of [0, 1]) {
        const scale = bluffScaleOf(bluffer(attentiveness), v, reads);
        expect(Number.isFinite(scale) && scale >= 0.5 && scale <= 1.5).toBe(true);
      }
    }
  }
});
