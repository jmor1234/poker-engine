import { decide } from "../../src/bots/decide";
import type { Profile } from "../../src/bots/profile";
import { observe, POPULATION_VPIP, type Reads, vpipOf } from "../../src/bots/reads";
import { seededRng } from "../../src/rng";
import { isLegal } from "../../src/rules";
import type { HandState } from "../../src/types";
import { playerView } from "../../src/view";
import { play, start } from "../helpers";

/**
 * The reads. `observe` is checked against hands the reducer really dealt, counted by hand and not by
 * action; `vpipOf` against arithmetic written out here, which is the oracle the code answers to. The
 * brain's own spots use the same hand-authored spots the rest of the bot tests do, and the read
 * values are chosen so the shrunk vpip is exact: 72 of 72 is 0.9 and 0 of 60 is 0.05.
 */

const holes = ["Ah Kh", "Qc Qd", "7s 2c"];
/** Three handed, button on seat 0: seat 1 is the small blind, seat 2 the big blind, seat 0 acts first. */
const dealt = () => start([15_000, 15_000, 15_000], holes);

const LOOSE: Reads = { p1: { dealt: 72, voluntary: 72 }, p2: { dealt: 72, voluntary: 72 } };
const TIGHT: Reads = { p1: { dealt: 60, voluntary: 0 }, p2: { dealt: 60, voluntary: 0 } };

test("a blind that folded is dealt in and not voluntary; a caller and a raiser both are", () => {
  const called = play(dealt(), "c", "f", "x");
  expect(observe({}, called)).toEqual({ p0: { dealt: 1, voluntary: 1 }, p1: { dealt: 1, voluntary: 0 }, p2: { dealt: 1, voluntary: 0 } });

  const raised = play(dealt(), "r300", "f", "f");
  expect(observe({}, raised)).toEqual({ p0: { dealt: 1, voluntary: 1 }, p1: { dealt: 1, voluntary: 0 }, p2: { dealt: 1, voluntary: 0 } });
});

test("the big blind that checked its option and bet the flop is dealt in and not voluntary", () => {
  // seat 1 folds its small blind, seat 2 checks the option and then leads the flop
  const bet = play(dealt(), "c", "f", "x", "b300");
  expect(bet.board.length).toBe(3);
  expect(observe({}, bet).p2).toEqual({ dealt: 1, voluntary: 0 });
});

test("a seat that called and then raised preflop counts once", () => {
  const s = play(dealt(), "c", "r400", "c", "r1200", "f", "f");
  expect(observe({}, s).p0).toEqual({ dealt: 1, voluntary: 1 });
});

test("hands accumulate, and the reads handed in are never mutated", () => {
  const first: Reads = observe({}, play(dealt(), "c", "f", "x"));
  const snapshot = structuredClone(first);
  const second = observe(first, play(dealt(), "f", "f"));

  expect(second).toEqual({ p0: { dealt: 2, voluntary: 1 }, p1: { dealt: 2, voluntary: 0 }, p2: { dealt: 2, voluntary: 0 } });
  expect(first).toEqual(snapshot);
  expect(second).not.toBe(first);
});

test("a hand that never started is refused, as afterHand refuses one", () => {
  expect(() => observe({}, { events: [] } as unknown as HandState)).toThrow(/hand that started/);
});

test("only the seats and the preflop action are read: the cards, the deck and the showdown are not", () => {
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
  expect(vpipOf({ a: { dealt: 12, voluntary: 12 } }, "a")).toBeCloseTo(0.65, 10);
  // (3.6 + 120) / 132 = 123.6 / 132
  expect(vpipOf({ a: { dealt: 120, voluntary: 120 } }, "a")).toBeCloseTo(0.93636, 4);
  // 3.6 / 32
  expect(vpipOf({ a: { dealt: 20, voluntary: 0 } }, "a")).toBeCloseTo(0.1125, 10);
  // the two the brain's spots rely on being exact
  expect(vpipOf(LOOSE, "p1")).toBeCloseTo(0.9, 10);
  expect(vpipOf(TIGHT, "p1")).toBeCloseTo(0.05, 10);
});

test("an inherited property name is nobody, not a player", () => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    expect(vpipOf({}, name)).toBe(POPULATION_VPIP);
    expect(vpipOf(LOOSE, name)).toBe(POPULATION_VPIP);
  }
});

const bot = (attentiveness: number, looseness = 0.5): Profile =>
  ({ id: "b", looseness, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness });

/**
 * The two tables the river spot straddles. Both are the same table on average: one opponent at 0.9
 * and one at 0.05, so the table mean is 0.475 either way. What differs is which of them folded and
 * which is doing the betting, and that alone is the whole read under the relative form.
 */
/** Seat 1 folded tight, seat 2 is still in and loose: the bettor is looser than the table. */
const LOOSE_IN: Reads = { p1: { dealt: 60, voluntary: 0 }, p2: { dealt: 72, voluntary: 72 } };
/** The same table with the two swapped: the bettor is tighter than the table. */
const TIGHT_IN: Reads = { p1: { dealt: 72, voluntary: 72 }, p2: { dealt: 60, voluntary: 0 } };

/**
 * Seat 0 on the river with a pocket pair under the board's top card, heads up against seat 2, which
 * is first to act postflop with the button on seat 1. Seat 1 folds preflop, so the table and the live
 * field are different sets and the relative read has something to say. The 2300 chip stacks are
 * chosen so the bar lands where the two reads straddle the hand. The arithmetic: looseness 0.5 puts
 * the base at 0.395 - 0.14 = 0.255; the pot is 200 and the bet 300, so the price is 300 / 800 = 0.375,
 * worth 0.2 * 0.375 * 0.5 = 0.0375; the commit is 300 / 2200 = 0.13636, worth 1.15 of that, 0.15682.
 * The bar with no read is 0.44932. The table mean is (0.9 + 0.05) / 2 = 0.475 in both records; at
 * attentiveness 1 a live read of 0.9 shifts 0.3 * (0.475 - 0.9) = -0.1275, to 0.32182, and a live read
 * of 0.05 shifts +0.1275, to 0.57682. Eights play 0.425, which is above the first and below the other
 * two.
 */
const river = () =>
  play(
    start([2_300, 2_300, 2_300], ["8c 8h", "Ah Kh", "Qc Jd"], "9s 4c 2d 7h 3s", 1),
    "f", "c", "x", "x", "x", "x", "x", "b300",
  );

test("an attentive bot calls the loose bettor and folds to the tight one; an inattentive bot ignores both", () => {
  const v = playerView(river(), 0);
  const acts = (attentiveness: number, reads: Reads) => decide(bot(attentiveness), v, seededRng(7), reads).action.type;

  expect(acts(1, LOOSE_IN)).toBe("call");
  expect(acts(1, TIGHT_IN)).toBe("fold");
  expect(acts(0, LOOSE_IN)).toBe("fold");
  expect(acts(0, TIGHT_IN)).toBe("fold");
  expect(acts(0, {})).toBe("fold");
});

test("a bet from a table where everyone plays alike is no evidence, however attentive the bot", () => {
  const v = playerView(river(), 0);
  const at = (attentiveness: number, reads: Reads) => decide(bot(attentiveness), v, seededRng(7), reads);

  const baseline = at(0, {});
  // both opponents read the same, so the live field is the table and the shift is 0 whatever the level
  for (const reads of [LOOSE, TIGHT]) expect(at(1, reads)).toEqual(baseline);
});

test("an all-in opponent is read like anyone else, and the bar stays bounded", () => {
  const shoved = play(
    start([2_300, 2_300, 2_300], ["8c 8h", "Ah Kh", "Qc Jd"], "9s 4c 2d 7h 3s", 1),
    "f", "c", "x", "x", "x", "x", "x", "b2200",
  );
  expect(shoved.seats[2]?.status).toBe("allIn");

  // commit is 1 here, so the bar sits at its 0.9 bound whatever the read takes off it, and a pocket
  // pair under the board is not a hand that calls a shove
  const d = decide(bot(1), playerView(shoved, 0), seededRng(7), LOOSE_IN);
  expect(d.action.type).toBe("fold");
  expect(Number.isFinite(d.thinkMs)).toBe(true);
});

test("a limped preflop pot is not a bet, so no read touches it", () => {
  const limped = play(dealt(), "c", "c");
  expect(limped.currentBet).toBe(limped.bigBlind);
  const at = (attentiveness: number, reads: Reads) => decide(bot(attentiveness), playerView(limped, 2), seededRng(7), reads);

  const baseline = at(0, {});
  for (const reads of [{}, LOOSE, TIGHT]) {
    expect(at(0, reads)).toEqual(baseline);
    expect(at(1, reads)).toEqual(baseline);
  }
});

test("every extreme of looseness, attentiveness and the read still decides legally", () => {
  const spots = [river(), play(dealt(), "r300"), play(dealt(), "c", "c", "x", "b300")];
  for (const state of spots) {
    const v = playerView(state, state.toAct);
    for (const looseness of [0, 1]) {
      for (const attentiveness of [0, 1]) {
        for (const reads of [{}, LOOSE, TIGHT, LOOSE_IN, TIGHT_IN]) {
          const d = decide(bot(attentiveness, looseness), v, seededRng(11), reads);
          expect(isLegal(v.legal, d.action)).toBe(true);
          expect(Number.isInteger(d.thinkMs) && d.thinkMs >= 0).toBe(true);
        }
      }
    }
  }
});
