import { freshDeck } from "../src/cards";
import { actionCap, apply, dealHand, startHand } from "../src/reducer";
import { seededRng } from "../src/rng";
import { play, setup, stacks, start } from "./helpers";

test("setup guards", () => {
  const rng = seededRng(1);
  expect(() => startHand(setup([1000]), rng)).toThrow(/2\.\.6/);
  expect(() => startHand(setup([1000, 1000, 1000, 1000, 1000, 1000, 1000]), rng)).toThrow(/2\.\.6/);
  expect(() => startHand(setup([1000, 0, 1000]), rng)).toThrow(/stack/);
  expect(() => startHand(setup([1000, 10.5, 1000]), rng)).toThrow(/stack/);
  expect(() => startHand(setup([1000, 1000, 1000], 3), rng)).toThrow(/button/);
  expect(() => startHand(setup([1000, 1000, 1000], 0, 0, 100), rng)).toThrow(/blind/);
  expect(() => startHand(setup([1000, 1000, 1000], 0, 200, 100), rng)).toThrow(/small blind/);
  const dup = setup([1000, 1000, 1000]);
  dup.seats[1]!.playerId = "p0";
  expect(() => startHand(dup, rng)).toThrow(/duplicate/);
});

test("two seats is the minimum; one seat is refused", () => {
  const rng = seededRng(1);
  expect(() => startHand(setup([1000, 1000]), rng)).not.toThrow();
  expect(() => startHand(setup([1000]), rng)).toThrow(/2\.\.6/);
});

test("deck guards", () => {
  const s = setup([1000, 1000, 1000]);
  expect(() => dealHand(s, freshDeck().slice(1))).toThrow(/52/);
  expect(() => dealHand(s, [0, ...freshDeck().slice(2), 0])).toThrow(/52/);
  expect(() => dealHand(s, [...freshDeck().slice(0, 51), 52])).toThrow(/52/);
});

test("the action cap exceeds any legal hand and throws when crossed", () => {
  const state = startHand(setup([100_000, 100_000, 100_000, 100_000, 100_000, 100_000]), seededRng(1));
  // a pure min-raise war at 1000bb six-handed is a few thousand actions; the cap must clear it
  expect(actionCap(state)).toBeGreaterThan(4000);
  const stuck = { ...state, actionCount: actionCap(state) };
  expect(() => apply(stuck, { type: "call" })).toThrow(/action cap/);
});

test("the logged action is a copy of the caller's object", () => {
  const state = startHand(setup([1000, 1000, 1000]), seededRng(1));
  const action = { type: "raise" as const, to: 300 };
  const next = apply(state, action);
  action.to = 999;
  const logged = next.events.find((e) => e.type === "action");
  expect(logged?.type === "action" && logged.action).toEqual({ type: "raise", to: 300 });
});

test("the setup snapshot in the log is a copy", () => {
  const s = setup([1000, 1000, 1000]);
  const state = startHand(s, seededRng(1));
  s.seats[0]!.stack = 1;
  const started = state.events[0];
  expect(started?.type === "handStarted" && started.setup.seats[0]!.stack).toBe(1000);
});

test("the think time is recorded on the action event, and omitted when none was given", () => {
  const state = startHand(setup([1000, 1000, 1000]), seededRng(1));
  const timed = apply(state, { type: "call" }, 420).events.filter((e) => e.type === "action").at(-1);
  expect(timed?.thinkMs).toBe(420);
  const untimed = apply(state, { type: "call" }).events.filter((e) => e.type === "action").at(-1);
  expect(untimed && "thinkMs" in untimed).toBe(false);
});

// Heads-up: the button posts the small blind, the other seat the big blind, and the button acts
// first preflop but last on every later street (the standard reversal for two-handed play).

test("heads-up, button seat 0: the button posts the small blind, the other seat the big blind, and the button acts first preflop", () => {
  const s = start([1000, 1000], ["Ah Ad", "Kh Kd"], "", 0, 5, 10);
  expect(s.seats.map((x) => x.handCommitted)).toEqual([5, 10]);
  expect(s.seats.map((x) => x.stack)).toEqual([995, 990]);
  expect(s.toAct).toBe(0);
});

test("heads-up, button seat 0: the big blind (non-button) acts first on the flop, turn and river", () => {
  const preflop = start([1000, 1000], ["Ah Ad", "Kh Kd"], "2h 5s 9c Jd Qh", 0, 5, 10);
  const flop = play(preflop, "c", "x");
  expect(flop.street).toBe("flop");
  expect(flop.toAct).toBe(1);
  const turn = play(flop, "x", "x");
  expect(turn.street).toBe("turn");
  expect(turn.toAct).toBe(1);
  const river = play(turn, "x", "x");
  expect(river.street).toBe("river");
  expect(river.toAct).toBe(1);
});

test("heads-up, button seat 0: a full hand checked to showdown conserves chips and pays the button's aces", () => {
  const s = play(
    start([1000, 1000], ["Ah Ad", "Kh Kd"], "2h 5s 9c Jd Qh", 0, 5, 10),
    "c", "x",
    "x", "x",
    "x", "x",
    "x", "x",
  );
  expect(s.street).toBe("complete");
  expect(stacks(s)).toEqual([1010, 990]);
  expect(stacks(s).reduce((a, b) => a + b, 0)).toBe(2000);
  expect(s.events).toContainEqual({ type: "potAwarded", pot: 0, seat: 0, amount: 20 });
});

test("heads-up, button seat 1 (mirror): seat 1 posts the small blind and acts first preflop; seat 0 posts the big blind and acts first postflop", () => {
  const preflop = start([1000, 1000], ["Kh Kd", "Ah Ad"], "2h 5s 9c Jd Qh", 1, 5, 10);
  expect(preflop.seats.map((x) => x.handCommitted)).toEqual([10, 5]);
  expect(preflop.toAct).toBe(1);
  const flop = play(preflop, "c", "x");
  expect(flop.street).toBe("flop");
  expect(flop.toAct).toBe(0);
  const s = play(flop, "x", "x", "x", "x", "x", "x");
  expect(s.street).toBe("complete");
  expect(stacks(s)).toEqual([990, 1010]);
  expect(s.events).toContainEqual({ type: "potAwarded", pot: 0, seat: 1, amount: 20 });
});

test("heads-up: a short stack shoves preflop, the big blind calls all-in, the board runs out with no side pot", () => {
  const s = play(
    start([1000, 100], ["Ah Ad", "Kh Kd"], "2h 5s 9c Jd Qh", 0, 5, 10),
    "r1000", "c",
  );
  expect(s.street).toBe("complete");
  const awards = s.events.filter((e) => e.type === "potAwarded");
  expect(awards).toEqual([{ type: "potAwarded", pot: 0, seat: 0, amount: 200 }]);
  expect(s.events).toContainEqual({ type: "uncalledReturned", seat: 0, amount: 900 });
  expect(stacks(s)).toEqual([1100, 0]);
  expect(stacks(s).reduce((a, b) => a + b, 0)).toBe(1100);
});

test("heads-up: a big blind that cannot cover the blind posts what it has and is marked all-in, same as any other short blind", () => {
  const s = start([1000, 4], ["Ah Ad", "Kh Kd"], "", 0, 5, 10);
  expect(s.seats[1]).toMatchObject({ handCommitted: 4, stack: 0, status: "allIn" });
  expect(s.toAct).toBe(0);
});
