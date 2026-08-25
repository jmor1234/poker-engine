import type { Event } from "../src/types";
import { play, stacks, start } from "./helpers";

const types = (events: Event[]) => events.map((e) => e.type);
const awards = (events: Event[]) =>
  events.flatMap((e) => (e.type === "potAwarded" ? [[e.pot, e.seat, e.amount]] : []));

test("everyone folds to a preflop raise: raiser gets the blinds and the uncalled part back", () => {
  const s = play(start([1000, 1000, 1000], ["Ah Kh", "Qc Qd", "7s 2c"]), "r300", "f", "f");
  expect(stacks(s)).toEqual([1150, 950, 900]);
  expect(types(s.events)).not.toContain("showdown");
  // pot is the blinds plus the raiser's own matched 100; the extra 200 was refunded first
  expect(awards(s.events)).toEqual([[0, 0, 250]]);
  expect(s.events).toContainEqual({ type: "uncalledReturned", seat: 0, amount: 200 });
});

test("a shove that gets folded to is refunded and the seat is no longer marked all-in", () => {
  const s = play(start([1000, 1000, 1000], ["Ah Kh", "Qc Qd", "7s 2c"]), "r1000", "f", "f");
  expect(stacks(s)).toEqual([1150, 950, 900]);
  expect(s.seats.map((x) => x.status)).toEqual(["active", "folded", "folded"]);
});

test("the event log alone reproduces every stack change", () => {
  const s = play(
    start([1000, 500, 200], ["2c 3d", "Kh Kd", "Ah Ad"], "7s 8s 9c Jd Qh"),
    "r1000", "c", "c",
  );
  const stacksFromLog = [1000, 500, 200];
  for (const e of s.events) {
    if (e.type === "blindPosted" || e.type === "action") stacksFromLog[e.seat]! -= e.amount;
    if (e.type === "uncalledReturned" || e.type === "potAwarded") stacksFromLog[e.seat]! += e.amount;
  }
  expect(stacksFromLog).toEqual(stacks(s));
  expect(s.seats.map((x) => x.status)).toEqual(["active", "active", "active"]);
});

test("a hand started from previous stacks with a non-zero button posts blinds and acts from the right seats", () => {
  const first = play(start([1000, 1000, 1000], ["Ah Kh", "Qc Qd", "7s 2c"]), "r300", "f", "f");
  const second = start(stacks(first), ["7s 2c", "Ah Kh", "Qc Qd"], "", 1);
  // button on seat 1: seat 2 posts the small blind, seat 0 the big blind, seat 1 acts first
  expect(second.seats.map((x) => x.handCommitted)).toEqual([100, 0, 50]);
  expect(second.toAct).toBe(1);
  expect(stacks(second)).toEqual([1050, 950, 850]);
});

test("six-max folds around to the big blind", () => {
  const holes = ["Ah Kh", "Qc Qd", "7s 2c", "8d 8c", "Jh Ts", "3c 3d"];
  const s = play(start([1000, 1000, 1000, 1000, 1000, 1000], holes), "f", "f", "f", "f", "f");
  expect(stacks(s)).toEqual([1000, 950, 1050, 1000, 1000, 1000]);
  expect(s.events.filter((e) => e.type === "action")).toHaveLength(5);
});

test("limped pot checked down to showdown: best hand wins", () => {
  const s = play(
    start([1000, 1000, 1000], ["Ah Kh", "Qc Qd", "7s 2c"], "Qs 5d 9h 3c 3h"),
    "c", "c", "x", // preflop
    "x", "x", "x", // flop
    "x", "x", "x", // turn
    "x", "x", "x", // river
  );
  expect(s.street).toBe("complete");
  expect(stacks(s)).toEqual([900, 1200, 900]);
  expect(types(s.events).filter((t) => t === "streetDealt")).toHaveLength(3);
  expect(types(s.events)).toContain("showdown");
});

test("three-way all-in preflop with side pots", () => {
  // seat0 shoves 1000, seat1 calls all-in 500, seat2 calls all-in 200
  const s = play(
    start([1000, 500, 200], ["2c 3d", "Kh Kd", "Ah Ad"], "7s 8s 9c Jd Qh"),
    "r1000", "c", "c",
  );
  expect(s.street).toBe("complete");
  // main pot 600 to seat2 (aces), side pot 600 to seat1 (kings), seat0 refunded 500
  expect(awards(s.events)).toEqual([
    [0, 2, 600],
    [1, 1, 600],
  ]);
  expect(stacks(s)).toEqual([500, 600, 600]);
  // no action events after the last call: the board ran out with no decisions
  const last = s.events.findIndex((e) => e.type === "action" && e.seat === 2);
  expect(s.events.slice(last + 1).filter((e) => e.type === "action")).toHaveLength(0);
});

test("short big blind posts all-in; callers still owe the full blind", () => {
  const s = play(
    start([1000, 1000, 60], ["Ah Kd", "Qc Qd", "2c 2d"], "2h 5s 9c Jd Kh"),
    "c", "c",
    "x", "x",
    "x", "x",
    "x", "x",
  );
  expect(s.street).toBe("complete");
  // main pot 180 (60 x 3) to the set of deuces; side pot 80 (40 x 2) to seat0 (pair of kings)
  expect(awards(s.events)).toEqual([
    [0, 2, 180],
    [1, 0, 80],
  ]);
  expect(stacks(s)).toEqual([980, 900, 180]);
});

test("split pot: odd cent goes to the first winner left of the button", () => {
  // blinds 1/2. preflop: seat0 calls 2, seat1 raises to 5, seat2 calls, seat0 calls -> 15
  // flop: seat1 bets 2, seat2 calls, seat0 calls -> 21. turn: seat1 bets 2, seat2 calls, seat0 folds -> 25
  const s = play(
    start([100, 100, 100], ["Ah Kh", "2c 2d", "3c 3d"], "5c 6d 7h 8s 9c", 0, 1, 2),
    "c", "r5", "c", "c",
    "b2", "c", "c",
    "b2", "c", "f",
    "x", "x",
  );
  expect(awards(s.events)).toEqual([
    [0, 1, 13],
    [0, 2, 12],
  ]);
  // seat0 put in 7 before folding; seats 1 and 2 put in 9 each
  expect(stacks(s)).toEqual([93, 104, 103]);
});

test("short all-in raise, then the original raiser calls and loses at showdown", () => {
  const s = play(
    start([1000, 1000, 1000, 450], ["Ah Kh", "Qc Qd", "7s 2c", "9c 9d"], "2h 5s 9h Jd 3c"),
    "c", "r300", "f", "f", "r450", "c",
  );
  expect(s.street).toBe("complete");
  // pot: 450 + 450 + blinds 150 = 1050 to seat3's set of nines
  expect(awards(s.events)).toEqual([[0, 3, 1050]]);
  expect(stacks(s)).toEqual([550, 950, 900, 1050]);
});

test("check-raise: min re-raise tracks the last full raise on the street", () => {
  const s = play(
    start([1000, 1000, 1000], ["Ah Kh", "Qc Qd", "7s 2c"], "Qs 5d 9h"),
    "c", "c", "x",
    "x", "b100", "r300",
  );
  expect(s.toAct).toBe(1);
  expect(s.minRaiseIncrement).toBe(200);
  const t = play(s, "r500", "f", "c");
  expect(t.street).toBe("turn");
  expect(stacks(t)).toEqual([400, 400, 800]);
});

test("a hand where one player is all-in and two live players keep betting", () => {
  // seat2 is short. preflop: seat0 raises 300, seat1 calls, seat2 calls all-in 150.
  // flop: seat1 bets 200, seat0 calls. turn and river checked.
  const s = play(
    start([1000, 1000, 150], ["Ah Ad", "Qc Qd", "7s 7c"], "2h 5s 9h Jd 3c"),
    "r300", "c", "c",
    "b200", "c",
    "x", "x",
    "x", "x",
  );
  expect(s.street).toBe("complete");
  // main pot 450 (150 x 3) and side pot 300 + 400 = 700, both to seat0's aces
  expect(awards(s.events)).toEqual([
    [0, 0, 450],
    [1, 0, 700],
  ]);
  expect(stacks(s)).toEqual([1650, 500, 0]);
});
