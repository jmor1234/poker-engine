import { hueOf, lastMove } from "../../app/table/labels";
import type { Event } from "../../src/types";

/**
 * Hand-authored event arrays, not engine output: the oracle is what a person reading the hand would expect the pill
 * beside each seat to say. A bet or a raise reads as its street total, everything else as the chips it put in, which
 * is the `amount` the reducer writes.
 */

const BLINDS: Event[] = [
  { type: "blindPosted", seat: 1, amount: 50 },
  { type: "blindPosted", seat: 2, amount: 100 },
];

test("the blinds are named by the order they were posted", () => {
  expect(lastMove(BLINDS, 1)).toEqual({ label: "SB", amount: 50 });
  expect(lastMove(BLINDS, 2)).toEqual({ label: "BB", amount: 100 });
  expect(lastMove(BLINDS, 3)).toBeNull();
});

test("a bet and a raise read as their street total, a call as the chips it moved", () => {
  const events: Event[] = [
    ...BLINDS,
    { type: "action", seat: 3, action: { type: "bet", to: 300 }, amount: 300 },
    { type: "action", seat: 4, action: { type: "raise", to: 900 }, amount: 900 },
    { type: "action", seat: 5, action: { type: "call" }, amount: 900 },
  ];
  expect(lastMove(events, 3)).toEqual({ label: "BET", amount: 300 });
  expect(lastMove(events, 4)).toEqual({ label: "RAISE", amount: 900 });
  expect(lastMove(events, 5)).toEqual({ label: "CALL", amount: 900 });
});

test("a raise from a blind reads the total it raised to, not the chips it added", () => {
  const events: Event[] = [...BLINDS, { type: "action", seat: 2, action: { type: "raise", to: 600 }, amount: 500 }];
  expect(lastMove(events, 2)).toEqual({ label: "RAISE", amount: 600 });
});

test("a check reads as a check with nothing moved", () => {
  const events: Event[] = [
    { type: "streetDealt", street: "flop", cards: [0, 1, 2] },
    { type: "action", seat: 1, action: { type: "check" }, amount: 0 },
  ];
  expect(lastMove(events, 1)).toEqual({ label: "CHECK", amount: 0 });
});

test("the last move wins: a seat that called and then folded reads as folded", () => {
  const events: Event[] = [
    ...BLINDS,
    { type: "action", seat: 3, action: { type: "call" }, amount: 100 },
    { type: "action", seat: 4, action: { type: "raise", to: 400 }, amount: 400 },
    { type: "action", seat: 3, action: { type: "fold" }, amount: 0 },
  ];
  expect(lastMove(events, 3)).toEqual({ label: "FOLD", amount: 0 });
});

test("a new street clears the moves made on the last one", () => {
  const preflop: Event[] = [...BLINDS, { type: "action", seat: 3, action: { type: "call" }, amount: 100 }];
  const events: Event[] = [...preflop, { type: "streetDealt", street: "flop", cards: [0, 1, 2] }];
  expect(lastMove(preflop, 3)).toEqual({ label: "CALL", amount: 100 });
  for (const seat of [1, 2, 3]) expect(lastMove(events, seat)).toBeNull();
  const turn: Event[] = [...events, { type: "action", seat: 1, action: { type: "bet", to: 250 }, amount: 250 }];
  expect(lastMove(turn, 1)).toEqual({ label: "BET", amount: 250 });
  expect(lastMove(turn, 2)).toBeNull();
});

test("a character's hue is the same every time and is a hue", () => {
  for (const id of ["bot-mel", "bot-doyle", "bot-rita", "", "bot-mel-2"]) {
    const hue = hueOf(id);
    expect(hue).toBe(hueOf(id));
    expect(Number.isInteger(hue)).toBe(true);
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
  }
});
