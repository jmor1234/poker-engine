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

test("successive short all-ins that together reach a full raise reopen action", () => {
  // blinds 50/100. seat3 calls 100. seat4 shoves to 160 (short). seat0 shoves to 230 (short alone,
  // but 130 over the last full raise level of 100, so action reopens for seat3).
  const s = play(start([230, 1000, 1000, 1000, 160], ["Ah Kh", "Qc Qd", "7s 2c", "9c 9d", "Jd Td"]), "c", "r160", "r230", "f", "f");
  expect(s.toAct).toBe(3);
  expect(s.minRaiseIncrement).toBe(130);
  expect(legalActions(s).raise).toEqual({ min: 360, max: 1000 });
});

test("a full all-in raise does reopen action", () => {
  const s = play(start([1000, 1000, 1000, 500], [...holes, "9c 9d"]), "c", "r300", "f", "f", "r500");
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
