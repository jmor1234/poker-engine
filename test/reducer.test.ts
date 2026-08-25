import { freshDeck } from "../src/cards";
import { dealHand, startHand } from "../src/reducer";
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

test("the setup snapshot in the log is a copy", () => {
  const s = setup([1000, 1000, 1000]);
  const state = startHand(s, seededRng(1));
  s.seats[0]!.stack = 1;
  const started = state.events[0];
  expect(started?.type === "handStarted" && started.setup.seats[0]!.stack).toBe(1000);
});
