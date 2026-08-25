import { awardPots, buildPots, refundUncalled } from "../src/pots";
import { seat } from "./helpers";

test("refund returns only the uncalled excess of the single largest commitment", () => {
  const seats = [seat(0, 0, 1000), seat(1, 0, 500), seat(2, 800, 200)];
  expect(refundUncalled(seats)).toEqual({ seat: 0, amount: 500 });
  expect(seats[0]!.stack).toBe(500);
  expect(seats[0]!.handCommitted).toBe(500);
});

test("refund goes to whichever seat holds the largest commitment", () => {
  const seats = [seat(0, 0, 300), seat(1, 0, 900, "allIn"), seat(2, 0, 300)];
  expect(refundUncalled(seats)).toEqual({ seat: 1, amount: 600 });
  expect(seats.map((s) => [s.stack, s.handCommitted])).toEqual([[0, 300], [600, 300], [0, 300]]);
  expect(seats[1]!.status).toBe("active");
});

test("no refund when the largest commitment is matched", () => {
  const seats = [seat(0, 0, 500), seat(1, 0, 500), seat(2, 800, 200)];
  expect(refundUncalled(seats)).toBeUndefined();
});

test("three-way all-in layers into main and side pots", () => {
  const seats = [seat(0, 0, 500), seat(1, 0, 500), seat(2, 0, 200)];
  expect(buildPots(seats)).toEqual([
    { amount: 600, eligible: [0, 1, 2] },
    { amount: 600, eligible: [0, 1] },
  ]);
});

test("folded chips go into the pot but the folder is not eligible", () => {
  const seats = [seat(0, 0, 500), seat(1, 700, 300, "folded"), seat(2, 0, 200)];
  expect(buildPots(seats)).toEqual([
    { amount: 600, eligible: [0, 2] },
    { amount: 400, eligible: [0] },
  ]);
});

test("dead money above the last live commitment goes to the highest contested layer", () => {
  // two players folded after committing 500 each; the all-in seats committed 100 and 200
  const seats = [seat(0, 500, 500, "folded"), seat(1, 500, 500, "folded"), seat(2, 0, 100), seat(3, 0, 200)];
  expect(buildPots(seats)).toEqual([
    { amount: 400, eligible: [2, 3] },
    { amount: 900, eligible: [3] },
  ]);
  // everyone folded to a seat that committed nothing: it takes it all
  const walk = [seat(0, 1000, 0), seat(1, 950, 50, "folded"), seat(2, 900, 100, "folded")];
  expect(buildPots(walk)).toEqual([{ amount: 150, eligible: [0] }]);
});

test("layers with identical eligibility merge", () => {
  const seats = [seat(0, 0, 500), seat(1, 0, 500), seat(2, 900, 100, "folded")];
  expect(buildPots(seats)).toEqual([{ amount: 1100, eligible: [0, 1] }]);
});

test("each pot goes to its best eligible hand", () => {
  const pots = [
    { amount: 600, eligible: [0, 1, 2] },
    { amount: 600, eligible: [0, 1] },
  ];
  const strength = (s: number) => [1, 2, 3][s]!;
  expect(awardPots(pots, strength, 0, 3)).toEqual([
    { pot: 0, seat: 2, amount: 600 },
    { pot: 1, seat: 1, amount: 600 },
  ]);
});

test("ties split evenly with the odd cent to the first seat left of the button", () => {
  const pots = [{ amount: 25, eligible: [0, 1, 2] }];
  const strength = () => 7;
  // button at 2: order of precedence is 0, 1, 2
  expect(awardPots(pots, strength, 2, 3)).toEqual([
    { pot: 0, seat: 0, amount: 9 },
    { pot: 0, seat: 1, amount: 8 },
    { pot: 0, seat: 2, amount: 8 },
  ]);
  // button at 0: precedence is 1, 2, 0
  expect(awardPots(pots, strength, 0, 3).map((a) => [a.seat, a.amount])).toEqual([
    [1, 9],
    [2, 8],
    [0, 8],
  ]);
});
