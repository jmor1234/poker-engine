import { CAST } from "../../src/bots/cast.ts";
import { decide } from "../../src/bots/decide.ts";
import { apply } from "../../src/reducer.ts";
import { seededRng } from "../../src/rng.ts";
import { playerView } from "../../src/view.ts";
import { start } from "../helpers.ts";
import { GUEST, simulateTable } from "./simulate.ts";

/**
 * The carrying harness. What it has to get right is money: a hand's deltas sum to zero against the
 * stacks that were dealt, and the only chips that ever enter the run are re-buys of seats that
 * busted. The reducer is the independent oracle for the rest and it is a strict one: `dealHand`
 * refuses a seat with a stack of zero or less, `finish` throws unless chips are conserved and every
 * final stack is a non-negative integer. So a run that completes has already proved that a seat at
 * zero was refilled before the deal and no stack went negative, and what is left to assert here is
 * that nothing else was handed out.
 */
const HANDS = 3000;
const SEED = 5;
const STACK = 15_000;
const profiles = [...CAST, GUEST];

let carried: ReturnType<typeof simulateTable>;
let reset: ReturnType<typeof simulateTable>;

beforeAll(() => {
  carried = simulateTable(profiles, HANDS, SEED, STACK, true);
  reset = simulateTable(profiles, HANDS, SEED, STACK, false);
}, 60_000);

test("a carrying run conserves chips: the seats' net deltas sum to zero", () => {
  const total = carried.rows.reduce((t, s) => t + s.net * HANDS, 0);
  expect(Math.abs(total)).toBeLessThan(1e-6);
});

test("the only chips a carrying run hands out are the re-buys, one buy-in each", () => {
  const refills = carried.rows.reduce((t, s) => t + s.refills, 0);
  const onTable = carried.table.finalStacks.reduce((t, x) => t + x, 0);
  expect(onTable).toBe(profiles.length * STACK + refills * STACK);
});

test("carrying reaches the regime the reset harness never sees: seats bust and re-buy", () => {
  const refills = carried.rows.reduce((t, s) => t + s.refills, 0);
  expect(refills).toBeGreaterThan(0);
  for (const s of carried.rows) expect(Number.isInteger(s.refills)).toBe(true);
});

test("on reset stacks nothing is ever refilled, and the two runs are different runs", () => {
  for (const s of reset.rows) expect(s.refills).toBe(0);
  expect(reset.rows.map((s) => s.net)).not.toEqual(carried.rows.map((s) => s.net));
});

/**
 * The short-stack end of that regime, which the equal-stack studies never reach: seat 1 is the small
 * blind with 30 cents, under the 50 the blind asks for, so posting it puts the seat all in for its
 * whole stack and the hand has to play on around it.
 */
test("a blind shorter than the small blind goes all in and the hand completes", () => {
  const s = start([15_000, 30, 15_000], ["Ah Kh", "Qc Qd", "7s 2c"]);
  expect(s.seats[1]?.stack).toBe(0);
  expect(s.seats[1]?.status).toBe("allIn");
  expect(s.seats[1]?.handCommitted).toBe(30);

  const rng = seededRng(1);
  let state = s;
  while (state.street !== "complete") {
    const d = decide(CAST[0]!, playerView(state, state.toAct), rng);
    state = apply(state, d.action, d.thinkMs);
  }
  expect(state.seats.reduce((t, seat) => t + seat.stack, 0)).toBe(30_030);
});
