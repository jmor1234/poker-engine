import { CAST } from "../src/bots/cast";
import { GUEST, simulate } from "./bots/simulate";

/**
 * The harness behind `npm run bots:stats`, run short. Absolute numbers belong to tuning and are read
 * from the script; what is asserted here is what tuning must never break.
 */
const HANDS = 400;
const stats = simulate([...CAST, GUEST], HANDS, 1);
const cast = new Map(CAST.map((m, i) => [m.name, stats[i]!]));
const of = (name: string) => cast.get(name)!;

test("the cast plays in its own order: Mel tightest, Yuki loosest", () => {
  const vpip = CAST.map((m) => of(m.name).vpip);
  expect(vpip).toEqual([...vpip].sort((a, b) => a - b));
  expect(of("Mel").vpip).toBeLessThan(of("Yuki").vpip);
});

test("nobody raises more hands than they play", () => {
  for (const s of stats) expect(s.pfr).toBeLessThanOrEqual(s.vpip);
});

test("Doyle raises the hands he plays and Sam calls with his", () => {
  expect(of("Doyle").pfr / of("Doyle").vpip).toBeGreaterThan(of("Sam").pfr / of("Sam").vpip);
});

test("nobody stacks off preflop at 150 big blinds", () => {
  for (const s of stats) expect(s.preflopAllIn).toBeLessThan(0.01);
});

test("Sam still pays people off", () => {
  expect(of("Sam").showdown).toBeGreaterThan(0.08);
});
