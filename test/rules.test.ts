import { apply } from "../src/reducer";
import { legalActions } from "../src/rules";
import { act, play, start } from "./helpers";

// 3 seats, button 0, so seat 1 is SB (50), seat 2 is BB (100), seat 0 acts first preflop.
const holes = ["Ah Kh", "Qc Qd", "7s 2c"];

test("first to act preflop faces the big blind: call to 100, raise min 200, no check", () => {
  const legal = legalActions(start([1000, 1000, 1000], holes));
  expect(legal).toEqual({ fold: true, check: false, call: { to: 100 }, raise: { min: 200, max: 1000 } });
});

test("big blind gets the option after limps: check or raise", () => {
  const s = play(start([1000, 1000, 1000], holes), "c", "c");
  expect(s.toAct).toBe(2);
  expect(legalActions(s)).toEqual({ fold: true, check: true, raise: { min: 200, max: 1000 } });
});

test("fresh street: check or bet, min bet is one big blind", () => {
  const s = play(start([1000, 1000, 1000], holes), "c", "c", "x");
  expect(s.street).toBe("flop");
  expect(s.toAct).toBe(1);
  expect(legalActions(s)).toEqual({ fold: true, check: true, bet: { min: 100, max: 900 } });
});

test("min raise equals the size of the last raise", () => {
  // preflop: seat0 raises to 300 (increment 200), next raise must reach 500
  const s = play(start([1000, 1000, 1000], holes), "r300");
  expect(legalActions(s).raise).toEqual({ min: 500, max: 1000 });
  // and after a 3-bet to 800 (increment 500), the next must reach 1300 but is capped by stack
  const t = play(s, "r800");
  expect(legalActions(t).raise).toEqual({ min: 1000, max: 1000 });
});

test("a stack smaller than the min raise can only shove", () => {
  const s = play(start([1000, 1000, 250], holes), "r300", "f");
  expect(legalActions(s)).toEqual({ fold: true, check: false, call: { to: 250 } });
});

test("short all-in: raises the bet, keeps the increment, does not reopen action", () => {
  // seat3 calls 100, seat0 raises to 300 (full), blinds fold, seat3 shoves 450 (increment 150 < 200)
  const s = play(start([1000, 1000, 1000, 450], [...holes, "9c 9d"]), "c", "r300", "f", "f");
  expect(legalActions(s).raise).toEqual({ min: 450, max: 450 });
  const t = play(s, "r450");
  expect(t.currentBet).toBe(450);
  expect(t.minRaiseIncrement).toBe(200);
  expect(t.toAct).toBe(0);
  // seat0 already acted and no full raise happened since: call or fold only
  expect(legalActions(t)).toEqual({ fold: true, check: false, call: { to: 450 } });
});

test("a seat that has not yet acted keeps its raise after a short all-in", () => {
  // flop: seat1 bets 100, seat2 (150 left) shoves to 150 (short), seat0 has not acted this street
  const s = play(start([1000, 1000, 250], holes, "2d 5h 9s"), "c", "c", "x", "b100", "r150");
  expect(s.toAct).toBe(0);
  expect(legalActions(s)).toEqual({ fold: true, check: false, call: { to: 150 }, raise: { min: 250, max: 900 } });
  // seat0 raises the minimum: a raise of 100 over the 150, so seat1's next minimum is 350, not more
  const t = play(s, "r250");
  expect(t.toAct).toBe(1);
  expect(t.minRaiseIncrement).toBe(100);
  expect(legalActions(t).raise).toEqual({ min: 350, max: 900 });
});

test("an all-in bet under one big blind: a seat that checked can only call or fold", () => {
  // flop: seat1 checks, seat2 (50 left) shoves 50, seat0 has not acted and may raise to 150
  const s = play(start([1000, 1000, 150], holes, "2d 5h 9s"), "c", "c", "x", "x", "b50");
  expect(s.toAct).toBe(0);
  expect(legalActions(s).raise).toEqual({ min: 150, max: 900 });
  const t = play(s, "c");
  expect(t.toAct).toBe(1);
  expect(legalActions(t)).toEqual({ fold: true, check: false, call: { to: 50 } });
  // had seat0 raised to 150 instead (100 over the 50), seat1 reopens with a minimum of 250
  const u = play(s, "r150");
  expect(u.minRaiseIncrement).toBe(100);
  expect(legalActions(u).raise).toEqual({ min: 250, max: 900 });
});

test("no bet or raise is offered when every opponent is all-in", () => {
  // blinds are both all-in from their posts; the button can only call or fold
  const s = start([1000, 50, 100], holes);
  expect(legalActions(s)).toEqual({ fold: true, check: false, call: { to: 100 } });
});

test("successive short all-ins that together reach a full raise reopen action", () => {
  // blinds 50/100. seat3 calls 100. seat4 shoves to 160 (short). seat0 shoves to 230 (short alone,
  // but 130 over the last full raise level of 100, so action reopens for seat3). seat1 calls, seat2 folds.
  const s = play(start([230, 1000, 1000, 1000, 160], ["Ah Kh", "Qc Qd", "7s 2c", "9c 9d", "Jd Td"]), "c", "r160", "r230", "c", "f");
  expect(s.toAct).toBe(3);
  // the reopening raise was only 70 over the 160, so the minimum increment stays at the big blind
  expect(s.minRaiseIncrement).toBe(100);
  expect(legalActions(s).raise).toEqual({ min: 330, max: 1000 });
});

test("a full all-in raise does reopen action", () => {
  // seat2 calls the 300 so a live opponent remains when seat3 shoves a full raise to 500
  const s = play(start([1000, 1000, 1000, 500], [...holes, "9c 9d"]), "c", "r300", "f", "c", "r500");
  expect(s.toAct).toBe(0);
  expect(legalActions(s).raise).toEqual({ min: 700, max: 1000 });
});

test("bet and raise amounts outside the bounds are rejected, never clamped", () => {
  const s = start([1000, 1000, 1000], holes);
  expect(() => apply(s, act("r150"))).toThrow(/illegal/);
  expect(() => apply(s, act("r1001"))).toThrow(/illegal/);
  expect(() => apply(s, act("r200.5"))).toThrow(/illegal/);
  expect(() => apply(s, act("x"))).toThrow(/illegal/);
  expect(() => apply(s, act("b200"))).toThrow(/illegal/);
});

test("no actions after the hand completes", () => {
  const s = play(start([1000, 1000, 1000], holes), "f", "f");
  expect(s.street).toBe("complete");
  expect(() => legalActions(s)).toThrow(/complete/);
});
