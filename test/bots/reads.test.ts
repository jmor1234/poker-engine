import { decide, readShiftOf } from "../../src/bots/decide";
import type { Profile } from "../../src/bots/profile";
import { aggressionOf, emptyRead, observe, POPULATION_VPIP, PRIOR_AGGRESSION, type Read, type Reads, vpipOf } from "../../src/bots/reads";
import { dealHand } from "../../src/reducer";
import { seededRng } from "../../src/rng";
import { isLegal } from "../../src/rules";
import type { HandState } from "../../src/types";
import { playerView } from "../../src/view";
import { play, rig, start } from "../helpers";

/**
 * The reads. `observe` is checked against hands the reducer really dealt, entries counted by hand and
 * decisions by action; `vpipOf` and `aggressionOf` against arithmetic written out here, which is the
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
  // every seat acted once: the call, the fold and the big blind's check. Only the raise is aggressive.
  const called = play(dealt(), "c", "f", "x");
  expect(observe({}, called)).toEqual({
    p0: { dealt: 1, voluntary: 1, acted: 1, aggressive: 0 },
    p1: { dealt: 1, voluntary: 0, acted: 1, aggressive: 0 },
    p2: { dealt: 1, voluntary: 0, acted: 1, aggressive: 0 },
  });

  const raised = play(dealt(), "r300", "f", "f");
  expect(observe({}, raised)).toEqual({
    p0: { dealt: 1, voluntary: 1, acted: 1, aggressive: 1 },
    p1: { dealt: 1, voluntary: 0, acted: 1, aggressive: 0 },
    p2: { dealt: 1, voluntary: 0, acted: 1, aggressive: 0 },
  });
});

/**
 * Button on seat 2, so seat 0 is the small blind and acts first after the flop as well as being the
 * one who raises: seat 0 raises and leads two streets, seat 1 calls twice and folds the turn, seat 2
 * folds preflop. The blinds seats 0 and 1 posted are not decisions, so neither is counted here.
 */
test("decisions are counted on every street, and only bets and raises are aggressive", () => {
  const hand = play(start([15_000, 15_000, 15_000], holes, "9s 4c 2d 7h 3s", 2), "f", "r300", "c", "b400", "c", "b900", "f");
  expect(observe({}, hand)).toEqual({
    p0: { dealt: 1, voluntary: 1, acted: 3, aggressive: 3 },
    p1: { dealt: 1, voluntary: 1, acted: 3, aggressive: 0 },
    p2: { dealt: 1, voluntary: 0, acted: 1, aggressive: 0 },
  });
});

test("the big blind that checked its option and bet the flop is dealt in and not voluntary", () => {
  // seat 1 folds its small blind, seat 2 checks the option and then leads the flop
  const bet = play(dealt(), "c", "f", "x", "b300");
  expect(bet.board.length).toBe(3);
  // the check is a decision and not an aggressive one; the bet is both
  expect(observe({}, bet).p2).toEqual({ dealt: 1, voluntary: 0, acted: 2, aggressive: 1 });
});

test("a seat that called and then raised preflop counts once", () => {
  const s = play(dealt(), "c", "r400", "c", "r1200", "f", "f");
  expect(observe({}, s).p0).toEqual({ dealt: 1, voluntary: 1, acted: 2, aggressive: 1 });
});

test("hands accumulate, and the reads handed in are never mutated", () => {
  const first: Reads = observe({}, play(dealt(), "c", "f", "x"));
  const snapshot = structuredClone(first);
  const second = observe(first, play(dealt(), "f", "f"));

  // the second hand ends before the big blind ever acts, so seat 2 has one decision to seat 0's two
  expect(second).toEqual({
    p0: { dealt: 2, voluntary: 1, acted: 2, aggressive: 0 },
    p1: { dealt: 2, voluntary: 0, acted: 2, aggressive: 0 },
    p2: { dealt: 2, voluntary: 0, acted: 1, aggressive: 0 },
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
  expect(aggressionOf({}, "nobody")).toBe(0.3);
  // a seat seen but never given a decision is the prior exactly: 3.6 / 12
  expect(aggressionOf({ a: emptyRead() }, "a")).toBeCloseTo(0.3, 10);
  // (3.6 + 12) / 24 = 15.6 / 24
  expect(aggressionOf({ a: { ...emptyRead(), acted: 12, aggressive: 12 } }, "a")).toBeCloseTo(0.65, 10);
  // the three the brain's spots rely on being exact: 72 of 72, 0 of 60, 14 of 20
  expect(aggressionOf({ a: { ...emptyRead(), acted: 72, aggressive: 72 } }, "a")).toBeCloseTo(0.9, 10);
  expect(aggressionOf({ a: { ...emptyRead(), acted: 60, aggressive: 0 } }, "a")).toBeCloseTo(0.05, 10);
  expect(aggressionOf({ a: { ...emptyRead(), acted: 20, aggressive: 14 } }, "a")).toBeCloseTo(0.55, 10);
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
  expect(reads["__proto__"]).toEqual({ dealt: 2, voluntary: 1, acted: 2, aggressive: 0 });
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
 * term is 0 in both records and only the second term moves. Seats with no decisions read the prior
 * 0.3 exactly, so a bettor at 0.9 sits against a table mean of 0.5 and the shift is
 * 0.3 * (0.5 - 0.9) = -0.12; a bettor at 0.05 sits against a mean of 0.216667 and the shift is
 * 0.3 * (0.216667 - 0.05) = +0.05.
 */
const PASSIVE_SEAT: Read = { ...MID, acted: 0, aggressive: 0 };
const FIRES_BETS_2 = table(PASSIVE_SEAT, PASSIVE_SEAT, { ...MID, acted: 72, aggressive: 72 });
const CALLS_BETS_2 = table(PASSIVE_SEAT, PASSIVE_SEAT, { ...MID, acted: 60, aggressive: 0 });
const EVERY_READ = [{}, LOOSE, TIGHT, LOOSE_BETS_2, TIGHT_BETS_2, LOOSE_BETS_0, TIGHT_BETS_0, FIRES_BETS_2, CALLS_BETS_2];

/**
 * Seat 0 on the river, heads up against seat 2, which is first to act postflop with the button on
 * seat 1. Seat 1 folds preflop. The 2300 chip stacks put the bar where the two reads straddle the
 * hands below. The arithmetic at looseness 0.5: the base is 0.395 - 0.14 = 0.255; the pot is 200 and
 * the bet 300, so the price is 300 / 800 = 0.375, worth 0.2 * 0.375 * 0.5 = 0.0375; the commit is
 * 300 / 2200 = 0.13636, worth 1.15 of that, 0.156818. The bar with no read is 0.449318, and at
 * looseness 0.35 it is 0.042 higher, 0.491318. The bar does not depend on the hand, so every spot
 * built on this line shares it and only the hole cards move.
 */
const river = (hole: string, board = "9s 4c 2d 7h 3s") =>
  play(
    start([2_300, 2_300, 2_300], [hole, "Ah Kh", "Qc Jd"], board, 1),
    "f", "c", "x", "x", "x", "x", "x", "b300",
  );

const acts = (state: HandState, profile: Profile, reads: Reads = {}) =>
  decide(profile, playerView(state, state.toAct), seededRng(7), reads).action.type;

test("a read on the bettor moves the bar in both directions", () => {
  // pocket eights under the board's top card: 0.4 + (8 - 2) / 12 * 0.05 = 0.425, under the 0.449318
  // bar, so the baseline is a fold. The loose bettor takes 0.12 off the bar, to 0.329318, and it calls.
  const eights = river("8c 8h");
  expect(acts(eights, bot(0))).toBe("fold");
  expect(acts(eights, bot(1), LOOSE_BETS_2)).toBe("call");

  // a pair of sevens on the board's second card with a six kicker: 0.5 + (6 - 2) / 12 * 0.05 =
  // 0.516667, over the bar, so the baseline is a call. The tight bettor puts 0.135 on, to 0.584318,
  // and it folds.
  const sevens = river("7c 6d");
  expect(acts(sevens, bot(0))).toBe("call");
  expect(acts(sevens, bot(1), TIGHT_BETS_2)).toBe("fold");
});

test("a bettor who fires at every pot is called lighter, and one who never bets is given credit", () => {
  // pocket eights again, 0.425 under the 0.449318 bar: the bettor enters pots exactly as often as
  // the table does, so this is the aggression reading on its own. At 0.9 against a mean of 0.5 it
  // takes 0.12 off the bar, to 0.329318, and the fold becomes a call.
  const eights = river("8c 8h");
  expect(acts(eights, bot(0), FIRES_BETS_2)).toBe("fold");
  expect(acts(eights, bot(1), FIRES_BETS_2)).toBe("call");

  // a pair of fours with an ace, 0.4 + (14 - 2) / 12 * 0.05 = 0.45, just over the bar: a call. The
  // bettor at 0.05 against a mean of 0.216667 puts 0.05 on, to 0.499318, and it folds.
  const fours = river("Ad 4h");
  expect(acts(fours, bot(0), CALLS_BETS_2)).toBe("call");
  expect(acts(fours, bot(1), CALLS_BETS_2)).toBe("fold");
});

test("the two readings are added, each at full strength, and never averaged", () => {
  const view = playerView(river("8c 8h"), 0);
  // the loose record's -0.12 is the VPIP term alone, since its seats have no decisions recorded
  expect(readShiftOf(bot(1), view, LOOSE_BETS_2)).toBeCloseTo(-0.12, 10);
  // the firing record's -0.12 is the aggression term alone
  expect(readShiftOf(bot(1), view, FIRES_BETS_2)).toBeCloseTo(-0.12, 10);
  // a bettor who is both reads as both: an average would still be -0.12
  const both = table({ ...MID, acted: 0, aggressive: 0 }, { ...LOW, acted: 0, aggressive: 0 }, { ...HIGH, acted: 72, aggressive: 72 });
  expect(readShiftOf(bot(1), view, both)).toBeCloseTo(-0.24, 10);
});

test("the read moves what the bot calls and not what it raises", () => {
  // a pair of sevens with a king, 0.5 + (13 - 2) / 12 * 0.05 = 0.545833, against a loose bettor at
  // looseness 0.5, with the aggression to raise anything it can. The bar is 0.449318 and the raise
  // bar 0.599318; the read takes 0.12 off the bar, to 0.329318, and the hand clears it easily. It
  // does not clear 0.599318, and a read that carried the raise bar down to 0.479318 with the bar
  // would raise here instead of calling.
  expect(acts(river("7c Kd"), bot(1, 0.5, 1), LOOSE_BETS_2)).toBe("call");
  // and with no read it is the same call, so what this spot pins is the raise bar and not the bar
  expect(acts(river("7c Kd"), bot(0, 0.5, 1))).toBe("call");
});

test("the table the bettor is measured against includes the bot itself", () => {
  // seat 0 reads 0.9, seat 1 0.55 and the bettor 0.05: the table mean is 0.5 with the bot counted and
  // 0.3 without it, so the shift is +0.135 or +0.075 and the bar 0.584318 or 0.524318. A pair of
  // sevens with a king, 0.5 + (13 - 2) / 12 * 0.05 = 0.545833, sits between the two: it folds only
  // while the bot is one of the players its own table norm is taken over.
  expect(acts(river("7c Kd"), bot(1), table(HIGH, MID, LOW))).toBe("fold");
});

test("attentiveness is a dial and not a switch: the same read half-taken decides the other way", () => {
  // pocket fives, 0.4 + (5 - 2) / 12 * 0.05 = 0.4125, at looseness 0.35 where the bar is 0.491318.
  // The full shift is -0.12, to 0.371318, and it calls; three tenths of it is -0.036, to 0.455318,
  // and it folds. Anything that took the shift whole once attentiveness left 0 would call at both.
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

  // the commit is 1 here, so the raw bar is 0.255 + 0.2 * (2200 / 4600) * 0.5 + 1.15 = 1.452826, and
  // the loose bettor's -0.12 leaves 1.332826. Only the 0.9 cap makes this callable: the nut flush is
  // 0.92 and calls, and without the cap no hand in the deck would.
  expect(acts(shoved, bot(1), LOOSE_BETS_2)).toBe("call");

  // and the cap is not a licence: a pair under the board's top card still folds a shove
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
  // so the bar is the base 0.255 and the raise bar 0.405. Four outs are worth 0.164769, so the hand
  // grades 0.314769 and it checks. With a check available no bar can change that, so what this spot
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

test("the shift itself is a finite number for every record and every spot", () => {
  const spots = [river("8c 8h"), facingRaise(), play(dealt(), "r300"), play(dealt(), "c", "c", "x", "b300")];
  for (const state of spots) {
    const v = playerView(state, state.toAct);
    for (const reads of EVERY_READ) {
      for (const attentiveness of [0, 1]) expect(Number.isFinite(readShiftOf(bot(attentiveness), v, reads))).toBe(true);
    }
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
        }
      }
    }
  }
});
