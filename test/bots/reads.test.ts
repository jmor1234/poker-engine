import { bluffScaleOf, decide, readShiftOf } from "../../src/bots/decide";
import type { Profile } from "../../src/bots/profile";
import { AGGRESSION_WEIGHT, aggressionOf, emptyRead, foldToPressureOf, observe, POPULATION_VPIP, PRIOR_AGGRESSION, PRIOR_FOLD, type Read, READ_WEIGHT, type Reads, vpipOf } from "../../src/bots/reads";
import { dealHand } from "../../src/reducer";
import { seededRng } from "../../src/rng";
import { isLegal } from "../../src/rules";
import type { HandState } from "../../src/types";
import { playerView } from "../../src/view";
import { play, rig, start } from "../helpers";

/**
 * The reads. `observe` is checked against hands the reducer really dealt, entries counted by hand and
 * decisions by action; every reading against arithmetic written out here, which is the
 * oracle the code answers to. The
 * brain's own spots are hand-authored, and every bar they turn on is written out in a comment as the
 * arithmetic it came from, so a spot that stopped meaning what it says fails rather than drifts.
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
  ({ id: "b", looseness, aggression, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness });

/**
 * The three read levels the spots are built from, chosen so the shrunk vpip is exact: 72 of 72 is 0.9,
 * 0 of 60 is 0.05 and 14 of 20 is 0.55. Every record below hands one of each to the three seats, in
 * some order, so the table mean is (0.55 + 0.9 + 0.05) / 3 = 0.5 whatever the order. What changes
 * between records is only which seat is doing the betting, which is the whole read under this form.
 */
const HIGH: Read = { ...emptyRead(), dealt: 72, voluntary: 72 };
const LOW: Read = { ...emptyRead(), dealt: 60, voluntary: 0 };
const MID: Read = { ...emptyRead(), dealt: 20, voluntary: 14 };
const table = (p0: Read, p1: Read, p2: Read): Reads => ({ p0, p1, p2 });

/** At attentiveness 1 the shift is 0.3 * (0.5 - 0.9) = -0.12 against a loose bettor. */
const LOOSE_BETS_2 = table(MID, LOW, HIGH);
/** And 0.3 * (0.5 - 0.05) = +0.135 against a tight one. */
const TIGHT_BETS_2 = table(MID, HIGH, LOW);
/** The same two with the bettor at seat 0, for the preflop spot. */
const LOOSE_BETS_0 = table(HIGH, MID, LOW);
const TIGHT_BETS_0 = table(LOW, MID, HIGH);
/**
 * The aggression reading, alone. Every seat enters pots equally often (14 of 20, 0.55), so the VPIP
 * term is 0 in both records and only the second term moves. The two seats that are not betting are
 * held at 0 of 8, which is 0.3 exactly, so a bettor at 48 of 48 (0.9) sits against a table mean of
 * (0.3 + 0.3 + 0.9) / 3 = 0.5 and the shift is 0.3 * (0.5 - 0.9) = -0.12; a bettor at 0 of 108 (0.05)
 * sits against a mean of 0.216667 and the shift is 0.3 * (0.216667 - 0.05) = +0.05.
 *
 * The deviations these records hand the brain are synthetic: they are built to be exact arithmetic,
 * not to be typical. A real table's spread on either reading is a few hundredths, so what the spots
 * pin is the direction and the weight, never the size of the shift a live room produces.
 */
const PASSIVE_SEAT: Read = { ...MID, acted: 8, aggressive: 0 };
const FIRES_BETS_2 = table(PASSIVE_SEAT, PASSIVE_SEAT, { ...MID, acted: 48, aggressive: 48 });
const CALLS_BETS_2 = table(PASSIVE_SEAT, PASSIVE_SEAT, { ...MID, acted: 108, aggressive: 0 });
const EVERY_READ = [{}, LOOSE, TIGHT, LOOSE_BETS_2, TIGHT_BETS_2, LOOSE_BETS_0, TIGHT_BETS_0, FIRES_BETS_2, CALLS_BETS_2];

/**
 * Seat 0 on the river, heads up against seat 2, which is first to act postflop with the button on
 * seat 1. Seat 1 folds preflop. The 2300 chip stacks and the 500 bet put the bar where the two reads
 * straddle the hands below. The arithmetic at looseness 0.5: the base is 0.395 + 0.13 - 0.14 = 0.385,
 * the 0.13 being the postflop shift; the pot is 200 and the bet 500, so the price is 500 / 1200 =
 * 0.41667, worth 0.2 * 0.41667 * 0.5 = 0.041667; the commit is 500 / 2200 = 0.227273, worth 1.15 of
 * that, 0.261364. The bar with no read is 0.688030, and at looseness 0.35 it is 0.042 higher,
 * 0.730030. The bar does not depend on the hand, so every spot built on this line shares it and only
 * the hole cards move.
 *
 * The bet was 300 while the grade was the made-hand ladder. Relative grading puts a pair on this dry
 * board well up the scale heads up (a pair of sixes beats 65% of what one opponent can hold, where
 * ace-king high beats 36%), so the price rose to land the bar among hands again.
 */
const river = (hole: string, board = "9s 4c 2d 7h 3s") =>
  play(
    start([2_300, 2_300, 2_300], [hole, "Ah Kh", "Qc Jd"], board, 1),
    "f", "c", "x", "x", "x", "x", "x", "b500",
  );

const acts = (state: HandState, profile: Profile, reads: Reads = {}) =>
  decide(profile, playerView(state, state.toAct), seededRng(7), reads).action.type;

test("a read on the bettor moves the bar in both directions", () => {
  // pocket sixes under the board's top card, 0.651 against one opponent, under the 0.688030 bar, so
  // the baseline is a fold. The loose bettor takes 0.12 off the bar, to 0.568030, and it calls.
  const sixes = river("6c 6h");
  expect(acts(sixes, bot(0))).toBe("fold");
  expect(acts(sixes, bot(1), LOOSE_BETS_2)).toBe("call");

  // a pair of sevens with a six kicker, 0.698, over the bar, so the baseline is a call. The tight
  // bettor puts 0.135 on, to 0.823030, and it folds.
  const sevens = river("7c 6d");
  expect(acts(sevens, bot(0))).toBe("call");
  expect(acts(sevens, bot(1), TIGHT_BETS_2)).toBe("fold");
});

test("a bettor who fires at every pot is called lighter, and one who never bets is given credit", () => {
  // pocket sixes again, 0.651 under the 0.688030 bar: the bettor enters pots exactly as often as
  // the table does, so this is the aggression reading on its own. At 0.9 against a mean of 0.5 it
  // takes 0.12 off the bar, to 0.568030, and the fold becomes a call.
  const sixes = river("6c 6h");
  expect(acts(sixes, bot(0), FIRES_BETS_2)).toBe("fold");
  expect(acts(sixes, bot(1), FIRES_BETS_2)).toBe("call");

  // a pair of sevens with a six, 0.698, just over the bar: a call. The bettor at 0.05 against a mean
  // of 0.216667 puts 0.05 on, to 0.738030, and it folds.
  const sevens = river("7c 6d");
  expect(acts(sevens, bot(0), CALLS_BETS_2)).toBe("call");
  expect(acts(sevens, bot(1), CALLS_BETS_2)).toBe("fold");
});

test("the two readings are added, each at full strength, and never averaged", () => {
  const view = playerView(river("8c 8h"), 0);
  // the loose record's -0.12 is the VPIP term alone, since its seats have no decisions recorded
  expect(readShiftOf(bot(1), view, LOOSE_BETS_2)).toBeCloseTo(-0.12, 10);
  // the firing record's -0.12 is the aggression term alone
  expect(readShiftOf(bot(1), view, FIRES_BETS_2)).toBeCloseTo(-0.12, 10);
  // a bettor who is both reads as both: an average would still be -0.12
  const both = table({ ...MID, acted: 8, aggressive: 0 }, { ...LOW, acted: 8, aggressive: 0 }, { ...HIGH, acted: 48, aggressive: 48 });
  expect(readShiftOf(bot(1), view, both)).toBeCloseTo(-0.24, 10);

  // and each term is its own weight on its own deviation. The literal -0.12 assertions above are the
  // oracle; these two only restate each term as its own imported constant times the deviation, so a
  // reader can see which weight owns which reading. With both weights at 0.3 a swap of the two terms is
  // not something a value can tell apart.
  expect(readShiftOf(bot(1), view, LOOSE_BETS_2)).toBeCloseTo(READ_WEIGHT * -0.4, 10);
  expect(readShiftOf(bot(1), view, FIRES_BETS_2)).toBeCloseTo(AGGRESSION_WEIGHT * -0.4, 10);
});

test("the read moves what the bot calls and not what it raises", () => {
  // a pair of sevens with a king, 0.737, against a loose bettor at looseness 0.5, with the aggression
  // to raise anything it can. The bar is 0.688030 and the raise bar 0.858030; the read takes 0.12 off
  // the bar, to 0.568030, and the hand clears it easily. It does not clear 0.858030, and a read that
  // carried the raise bar down to 0.738030 with the bar would raise here instead of calling.
  expect(acts(river("7c Kd"), bot(1, 0.5, 1), LOOSE_BETS_2)).toBe("call");
  // and with no read it is the same call, so what this spot pins is the raise bar and not the bar
  expect(acts(river("7c Kd"), bot(0, 0.5, 1))).toBe("call");
});

test("the table the bettor is measured against includes the bot itself", () => {
  // seat 0 reads 0.9, seat 1 0.55 and the bettor 0.05: the table mean is 0.5 with the bot counted and
  // 0.3 without it, so the shift is +0.135 or +0.075 and the bar 0.823030 or 0.763030. A pair of
  // nines with an eight, 0.802, sits between the two: it folds only while the bot is one of the
  // players its own table norm is taken over.
  expect(acts(river("9c 8d"), bot(1), table(HIGH, MID, LOW))).toBe("fold");
});

test("attentiveness is a dial and not a switch: the same read half-taken decides the other way", () => {
  // pocket fives, 0.653 against one opponent, at looseness 0.35 where the bar is 0.730030. The full
  // shift is -0.12, to 0.610030, and it calls; three tenths of it is -0.036, to 0.694030, and it
  // folds. Anything that took the shift whole once attentiveness left 0 would call at both.
  const fives = river("5c 5d");
  expect(acts(fives, bot(0, 0.35))).toBe("fold");
  expect(acts(fives, bot(0.3, 0.35), LOOSE_BETS_2)).toBe("fold");
  expect(acts(fives, bot(1, 0.35), LOOSE_BETS_2)).toBe("call");
});

test("an all-in opponent is read like anyone else, and the bar stays bounded", () => {
  const shoved = play(
    start([2_300, 2_300, 2_300], ["As Ks", "Ah Kh", "Qc Jd"], "9s 4s 2d 7h 3s", 1),
    "f", "c", "x", "x", "x", "x", "x", "b2200",
  );
  expect(shoved.seats[2]?.status).toBe("allIn");

  // the commit is 1 here, so the raw bar is 0.385 + 0.2 * (2200 / 4600) * 0.5 + 1.15 = 1.582826, and
  // the loose bettor's -0.12 leaves 1.462826. Only the 0.95 cap makes this callable: the nut flush is
  // 1 and calls, and without the cap no hand in the deck would.
  expect(acts(shoved, bot(1), LOOSE_BETS_2)).toBe("call");

  // and the cap is not a licence: a pair of eights, 0.70 against one opponent, still folds a shove
  const eights = play(
    start([2_300, 2_300, 2_300], ["8c 8h", "Ah Kh", "Qc Jd"], "9s 4s 2d 7h 3s", 1),
    "f", "c", "x", "x", "x", "x", "x", "b2200",
  );
  const d = decide(bot(1), playerView(eights, 0), seededRng(7), LOOSE_BETS_2);
  expect(d.action.type).toBe("fold");
  expect(Number.isFinite(d.thinkMs)).toBe(true);
});

/**
 * Seat 1, the small blind, facing a raise to 300 from seat 0 at 2300 chip stacks. The pot is 450 and
 * the call 250, so the price is 250 / 700 = 0.357143, worth 0.035714; the commit is 250 / 2250 =
 * 0.111111, worth 0.127778; the bar is 0.418492. K-J offsuit is Chen 7 plus its tie-break, 0.350338.
 * A call here is a VPIP event, so the preflop bands are read-affected wherever a raise is faced; only
 * opening and limped decisions are untouched by construction.
 */
const facingRaise = () => play(start([2_300, 2_300, 2_300], ["Ah Ad", "Kh Jd", "7s 2c"], "", 0), "r300");

test("a preflop call of a raise moves with the read on the raiser", () => {
  const spot = facingRaise();
  expect(spot.toAct).toBe(1);
  expect(acts(spot, bot(0))).toBe("fold");
  // -0.12, to 0.298492: K-J is now worth calling
  expect(acts(spot, bot(1), LOOSE_BETS_0)).toBe("call");
  // +0.135, to 0.553492
  expect(acts(spot, bot(1), TIGHT_BETS_0)).toBe("fold");
  // the credit lifts the raise bar with the bar: a hand the bot cannot call is folded, never raised,
  // even at aggression 1 (with the raise bar left on the unshifted raw it sat at 0.434492, under A-Q's
  // 0.4504, and the bot raised what it had just decided it could not call)
  const aq = play(start([2_300, 2_300, 2_300], ["Ah Ad", "Ac Qd", "7s 2c"], "", 0), "r300");
  expect(acts(aq, bot(1, 0.5, 1), TIGHT_BETS_0)).toBe("fold");
});

test("a limped pot has no aggressor, so no read reaches the small blind's call", () => {
  // seat 0 limps and seat 1 has 50 to call into a pot of 250: price 50 / 300 = 0.166667 worth
  // 0.016667, commit 50 / 2250 = 0.022222 worth 0.025556, so the bar is 0.297222 and K-J at 0.350338
  // calls. A shift of +0.135 from either record that names a tight seat would fold it, so this spot
  // only stays a call while the gate holds.
  const limped = play(start([2_300, 2_300, 2_300], ["Ah Ad", "Kh Jd", "7s 2c"], "", 0), "c");
  expect(limped.toAct).toBe(1);
  expect(limped.currentBet).toBe(limped.bigBlind);
  expect(playerView(limped, 1).aggressor).toBeUndefined();

  const baseline = decide(bot(0), playerView(limped, 1), seededRng(7), {});
  expect(baseline.action.type).toBe("call");
  for (const reads of EVERY_READ) {
    expect(decide(bot(0), playerView(limped, 1), seededRng(7), reads)).toEqual(baseline);
    expect(decide(bot(1), playerView(limped, 1), seededRng(7), reads)).toEqual(baseline);
  }
});

test("a street checked to the bot has no aggressor either, and the bot's own bet does not move", () => {
  // seat 0 with a gutshot on the flop, heads up after seat 1 folded and checked to: nothing to call,
  // so the bar is the base 0.385 and the raise bar 0.555. The hand grades 0.249, four outs on top of
  // a hand that is behind one opponent, and it checks. With a check available no bar can change that, so what this spot
  // pins is the gate itself: no aggressor on a checked-to street, and the decision the same across
  // every record.
  const flop = play(start([15_000, 15_000, 15_000], ["9c 8d", "Ah Kh", "Qc Jd"], "6h 5s 2c", 1), "f", "c", "x", "x");
  expect(flop.toAct).toBe(0);
  expect(flop.currentBet).toBe(0);
  expect(playerView(flop, 0).aggressor).toBeUndefined();

  const baseline = decide(bot(0, 0.5, 1), playerView(flop, 0), seededRng(7), {});
  expect(baseline.action.type).toBe("check");
  for (const reads of EVERY_READ) {
    expect(decide(bot(0, 0.5, 1), playerView(flop, 0), seededRng(7), reads)).toEqual(baseline);
    expect(decide(bot(1, 0.5, 1), playerView(flop, 0), seededRng(7), reads)).toEqual(baseline);
  }
});

test("a bettor who reads like the table is no evidence, however attentive the bot", () => {
  const spot = river("8c 8h");
  const baseline = decide(bot(0), playerView(spot, 0), seededRng(7), {});
  // every seat at 0.9, or every seat at 0.05: the bettor is the table and the shift is 0 either way
  for (const level of [HIGH, LOW]) {
    expect(decide(bot(1), playerView(spot, 0), seededRng(7), table(level, level, level))).toEqual(baseline);
  }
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
          expect(Number.isFinite(readShiftOf(bot(attentiveness), v, reads))).toBe(true);
        }
      }
    }
  }
});

/**
 * Seat 0 on the flop, checked to by seat 2 after seat 1 folded preflop, so there is one live opponent
 * and `canBluff` is open. K-Q on 9-4-2 rainbow has not paired and draws to nothing, 0.47, under the
 * 0.555 raise bar at looseness 0.5, and there is no bet to answer, so the bar and the read on it are
 * out of the picture and the only thing deciding is the bluff roll. `decide` draws twice here, the
 * think time and then the bluff, and seed 5's second draw is 0.772743: at `bluff` 0.7 that roll
 * refuses the bluff on its own, clears 0.7 * 1.333333 = 0.933333 when the live field reads as
 * folders, and stays refused at 0.7 * 0.533333 = 0.373333 when it reads as callers. Both directions
 * decide the spot.
 */
const checkedTo = () =>
  play(start([2_300, 2_300, 2_300], ["Kc Qd", "Ah Kh", "Jc Td"], "9s 4c 2d", 1), "f", "c", "x", "x");

const bluffer = (attentiveness: number, bluff = 0.7): Profile =>
  ({ id: "b", looseness: 0.5, aggression: 0, bluff, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness });

/** The bluff spot's own rng: seed 5, whose second draw is the roll the comment above is written on. */
const bluffs = (state: HandState, profile: Profile, reads: Reads) =>
  decide(profile, playerView(state, 0), seededRng(5), reads).action.type;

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
  // the same folding field and the same 0.772743 roll, with only attentiveness moving. The deviation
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
