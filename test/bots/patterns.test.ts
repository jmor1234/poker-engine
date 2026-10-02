import type { Action, HandState, PlayerView } from "../../src/types.ts";
import { playerView } from "../../src/view.ts";
import { play, start } from "../helpers.ts";
import { BARRELS, FOLDER, PATTERN_PROFILE, PRESSURE, RERAISE, RIVER, SHOVE, STATION } from "./patterns.ts";
import { GUEST, simulateTable } from "./simulate.ts";

/**
 * A counting wrapper around the brain, so the harness test can prove a scripted seat never reached
 * it. Hoisted with the mock, which vitest lifts above the imports.
 */
const { brainSeats } = vi.hoisted(() => ({ brainSeats: [] as number[] }));
vi.mock("../../src/bots/decide.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bots/decide.ts")>();
  return {
    ...actual,
    decide: (...args: Parameters<typeof actual.decide>) => {
      brainSeats.push(args[1].seat);
      return actual.decide(...args);
    },
  };
});

const holes = ["Ah Kh", "Qc Qd", "7s 2c"];
const deep = [15_000, 15_000, 15_000];
const view = (s: HandState): PlayerView => playerView(s, s.toAct);

/**
 * The legal-action shapes a script can meet, each built by the reducer rather than by hand, so what
 * the scripts are walked over is what the engine really offers. Button 1 makes seat 1 first to act
 * preflop, which is what leaves room for a raise and a re-raise in front of the seat under test.
 */
const shapes = {
  /** Preflop, first in, the big blind standing: call, raise or fold. */
  facingBlind: () => view(start(deep, holes, "", 1)),
  /** Preflop, the big blind with the pot limped to him: check is legal. */
  option: () => view(play(start(deep, holes, "", 1), "c", "c")),
  /** Preflop, one raise in front. */
  facingRaise: () => view(play(start(deep, holes, "", 1), "r300", "c")),
  /** Preflop, a raise and a re-raise in front. */
  facingReRaise: () => view(play(start(deep, holes, "", 1), "r300", "r900")),
  /** Preflop, an all-in in front: no raise is legal, only call or fold. */
  facingAllIn: () => view(play(start(deep, holes, "", 1), "r15000")),
  /** Flop, checked to the seat: bet is legal and so is check. */
  flopChecked: () => view(play(start(deep, holes, "Td 8s 3h", 1), "c", "c", "x")),
  /** Flop, a bet in front. */
  flopFacingBet: () => view(play(start(deep, holes, "Td 8s 3h", 1), "c", "c", "x", "b300")),
  /** Flop, an all-in bet in front: no raise is legal. */
  flopFacingAllIn: () => view(play(start(deep, holes, "Td 8s 3h", 1), "c", "c", "x", "b14900")),
};

/** What each shape offers, so the cases below are read against the engine and not against a guess. */
test("the shapes are the shapes the cases claim", () => {
  expect(shapes.facingBlind().legal.check).toBe(false);
  expect(shapes.option().legal.check).toBe(true);
  expect(shapes.facingRaise().bets.reduce((t, n) => t + n, 0)).toBe(1);
  expect(shapes.facingReRaise().bets.reduce((t, n) => t + n, 0)).toBe(2);
  expect(shapes.facingAllIn().legal.raise).toBeUndefined();
  expect(shapes.flopChecked().legal.bet).toEqual({ min: 100, max: 14_900 });
  expect(shapes.flopFacingBet().legal.raise).toBeDefined();
  expect(shapes.flopFacingAllIn().legal.raise).toBeUndefined();
});

const walk = (script: (v: PlayerView) => Action) =>
  Object.fromEntries(Object.entries(shapes).map(([name, of]) => [name, script(of())]));

test("BARRELS bets the minimum postflop, calls everything, and never raises or folds", () => {
  expect(walk(BARRELS)).toEqual({
    facingBlind: { type: "call" },
    option: { type: "check" },
    facingRaise: { type: "call" },
    facingReRaise: { type: "call" },
    facingAllIn: { type: "call" },
    flopChecked: { type: "bet", to: 100 },
    flopFacingBet: { type: "call" },
    flopFacingAllIn: { type: "call" },
  });
});

test("STATION checks when he can and calls when he cannot, on every shape", () => {
  expect(walk(STATION)).toEqual({
    facingBlind: { type: "call" },
    option: { type: "check" },
    facingRaise: { type: "call" },
    facingReRaise: { type: "call" },
    facingAllIn: { type: "call" },
    flopChecked: { type: "check" },
    flopFacingBet: { type: "call" },
    flopFacingAllIn: { type: "call" },
  });
});

test("FOLDER calls one preflop bet, folds to a re-raise, and gives up to any bet postflop", () => {
  expect(walk(FOLDER)).toEqual({
    facingBlind: { type: "call" },
    option: { type: "check" },
    facingRaise: { type: "call" },
    facingReRaise: { type: "fold" },
    facingAllIn: { type: "call" },
    flopChecked: { type: "check" },
    flopFacingBet: { type: "fold" },
    flopFacingAllIn: { type: "fold" },
  });
});

test("RIVER is STATION off the river, and bets the pot, clamped to the legal range, on it", () => {
  expect(RIVER(shapes.facingRaise())).toEqual({ type: "call" });
  expect(RIVER(shapes.flopChecked())).toEqual({ type: "check" });

  const river = (pot: number, legal: PlayerView["legal"]): PlayerView => ({ ...shapes.flopChecked(), street: "river", pot, legal });
  const { legal: betLegal } = shapes.flopChecked();

  expect(RIVER(river(3_000, betLegal))).toEqual({ type: "bet", to: 3_000 });
  expect(RIVER(river(50, betLegal))).toEqual({ type: "bet", to: betLegal.bet?.min });
  expect(RIVER(river(20_000, betLegal))).toEqual({ type: "bet", to: betLegal.bet?.max });
  expect(RIVER(river(3_000, { fold: true, check: false, call: { to: 300 } }))).toEqual({ type: "call" });
});

test("PRESSURE is STATION preflop, and bets the pot on every postflop street when a bet is legal", () => {
  expect(PRESSURE(shapes.facingBlind())).toEqual({ type: "call" });
  expect(PRESSURE(shapes.option())).toEqual({ type: "check" });
  expect(PRESSURE(shapes.facingRaise())).toEqual({ type: "call" });
  expect(PRESSURE(shapes.facingReRaise())).toEqual({ type: "call" });
  expect(PRESSURE(shapes.facingAllIn())).toEqual({ type: "call" });

  expect(PRESSURE(shapes.flopChecked())).toEqual({ type: "bet", to: shapes.flopChecked().pot });
  expect(PRESSURE(shapes.flopFacingBet())).toEqual({ type: "call" });
  expect(PRESSURE(shapes.flopFacingAllIn())).toEqual({ type: "call" });
});

test("SHOVE raises all in preflop whenever a raise or bet is legal, calls an all-in, and is STATION postflop except when called", () => {
  expect(walk(SHOVE)).toEqual({
    facingBlind: { type: "raise", to: shapes.facingBlind().legal.raise?.max },
    option: { type: "raise", to: shapes.option().legal.raise?.max },
    facingRaise: { type: "raise", to: shapes.facingRaise().legal.raise?.max },
    facingReRaise: { type: "raise", to: shapes.facingReRaise().legal.raise?.max },
    facingAllIn: { type: "call" },
    flopChecked: { type: "check" },
    flopFacingBet: { type: "call" },
    flopFacingAllIn: { type: "call" },
  });
});

test("RERAISE raises to three times the current bet preflop whenever a raise is legal, calls an all-in, and is STATION postflop", () => {
  expect(walk(RERAISE)).toEqual({
    facingBlind: { type: "raise", to: 300 },
    option: { type: "raise", to: 300 },
    facingRaise: { type: "raise", to: 900 },
    facingReRaise: { type: "raise", to: 2_700 },
    facingAllIn: { type: "call" },
    flopChecked: { type: "check" },
    flopFacingBet: { type: "call" },
    flopFacingAllIn: { type: "call" },
  });
  // three times the bet past the stack is clamped to the shove
  const deepWar = view(play(start(deep, holes, "", 1), "r300", "r900", "r2700", "r8100"));
  expect(RERAISE(deepWar)).toEqual({ type: "raise", to: 15_000 });
});

/**
 * The harness path. Seat 0 is scripted, so the brain must never be asked what seat 0 does, and the
 * seat must still be a seat: dealt in, counted, and playing a pattern the stats can see.
 */
test("a scripted seat never reaches the brain, and is still a seat in the run", () => {
  brainSeats.length = 0;
  const profiles = [PATTERN_PROFILE, ...new Array(5).fill(GUEST).map((p, i) => ({ ...(p as typeof GUEST), id: `sim-${i}` }))];
  const run = simulateTable(profiles, 200, 3, 15_000, true, new Map([[0, STATION]]));

  expect(brainSeats.length).toBeGreaterThan(0);
  expect(brainSeats).not.toContain(0);
  const me = run.rows[0] as (typeof run.rows)[number];
  expect(me.hands).toBe(200);
  expect(me.pfr).toBe(0);
  expect(me.vpip).toBeGreaterThan(0.5);
});

/** RIVER against five FOLDERs, who fold to any bet: every river bet he makes should win uncalled. */
test("river counters: a FOLDER table folds to every river bet, so RIVER's bets and uncalled match", () => {
  const profiles = [PATTERN_PROFILE, ...new Array(5).fill(GUEST).map((p, i) => ({ ...(p as typeof GUEST), id: `sim-${i}` }))];
  const scripted = new Map([
    [0, RIVER],
    [1, FOLDER],
    [2, FOLDER],
    [3, FOLDER],
    [4, FOLDER],
    [5, FOLDER],
  ]);
  const run = simulateTable(profiles, 300, 5, 15_000, false, scripted);
  const me = run.rows[0] as (typeof run.rows)[number];
  expect(me.streets.river.bets).toBeGreaterThan(0);
  expect(me.streets.river.uncalled).toBe(me.streets.river.bets);
  // five live folders per uncalled bet, so this is the loose sanity bound and not a tight one
  expect(me.streets.river.foldedBetter).toBeGreaterThan(0);
  expect(me.streets.river.foldedBetter).toBeLessThanOrEqual(me.streets.river.uncalled * 5);

  const stationScripted = new Map(scripted);
  stationScripted.set(0, STATION);
  const station = simulateTable(profiles, 300, 5, 15_000, false, stationScripted);
  const stationMe = station.rows[0] as (typeof station.rows)[number];
  expect(stationMe.streets.river.bets).toBe(0);
});
