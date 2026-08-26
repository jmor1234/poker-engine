import { freshDeck } from "../src/cards";
import { actionCap, apply, dealHand, startHand } from "../src/reducer";
import { seededRng } from "../src/rng";
import { setup } from "./helpers";

test("setup guards", () => {
  const rng = seededRng(1);
  expect(() => startHand(setup([1000, 1000]), rng)).toThrow(/3\.\.6/);
  expect(() => startHand(setup([1000, 1000, 1000, 1000, 1000, 1000, 1000]), rng)).toThrow(/3\.\.6/);
  expect(() => startHand(setup([1000, 0, 1000]), rng)).toThrow(/stack/);
  expect(() => startHand(setup([1000, 10.5, 1000]), rng)).toThrow(/stack/);
  expect(() => startHand(setup([1000, 1000, 1000], 3), rng)).toThrow(/button/);
  expect(() => startHand(setup([1000, 1000, 1000], 0, 0, 100), rng)).toThrow(/blind/);
  expect(() => startHand(setup([1000, 1000, 1000], 0, 200, 100), rng)).toThrow(/small blind/);
  const dup = setup([1000, 1000, 1000]);
  dup.seats[1]!.playerId = "p0";
  expect(() => startHand(dup, rng)).toThrow(/duplicate/);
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
