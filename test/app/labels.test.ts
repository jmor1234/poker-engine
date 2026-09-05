import { hueOf, lastMove, presets } from "../../app/table/labels";
import type { Event, PlayerView } from "../../src/types";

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

/**
 * Presets. Hand-authored views, not engine output: the oracle is the pot-sized raise a poker player would work out on
 * paper, `currentBet + (pot + toCall)`, rounded to the small blind and clamped to what the table will take.
 */
function view(over: Partial<PlayerView>): PlayerView {
  return {
    seat: 0,
    holeCards: [0, 1],
    board: [],
    street: "flop",
    seats: [{ index: 0, playerId: "hero", stack: 10000, streetCommitted: 0, handCommitted: 0, status: "active" }],
    button: 0,
    bigBlind: 100,
    pot: 0,
    currentBet: 0,
    bets: [0],
    legal: { fold: true, check: true },
    ...over,
  };
}

test("an unopened pot: the pot bet is the pot and the half is half of it", () => {
  const amounts = presets(view({ pot: 300, currentBet: 0, legal: { fold: true, check: true, bet: { min: 100, max: 5000 } } }), 50);
  expect(amounts).toEqual([
    { name: "Min", amount: 100 },
    { name: "½ Pot", amount: 150 },
    { name: "Pot", amount: 300 },
    { name: "All-In", amount: 5000 },
  ]);
});

test("facing a bet: the pot raise calls first, so it is the bet plus the pot the call would make", () => {
  const amounts = presets(
    view({
      pot: 500,
      currentBet: 200,
      seats: [{ index: 0, playerId: "hero", stack: 10000, streetCommitted: 0, handCommitted: 0, status: "active" }],
      legal: { fold: true, check: false, call: { to: 200 }, raise: { min: 400, max: 10000 } },
    }),
    50,
  );
  expect(amounts.map((p) => p.amount)).toEqual([400, 550, 900, 10000]);
});

test("chips the hero already put in this street are not owed again", () => {
  // The big blind's option: 100 is already in, so nothing is to call and the pot raise is 100 + 150. Half of that,
  // 175, is under the minimum raise and clamps up to it.
  const amounts = presets(
    view({
      street: "preflop",
      pot: 150,
      currentBet: 100,
      seats: [{ index: 0, playerId: "hero", stack: 10000, streetCommitted: 100, handCommitted: 100, status: "active" }],
      legal: { fold: true, check: true, call: { to: 100 }, raise: { min: 200, max: 10000 } },
    }),
    50,
  );
  expect(amounts.map((p) => p.amount)).toEqual([200, 200, 250, 10000]);
});

test("a pot bigger than the stack clamps to the top of the range, all-in and pot alike", () => {
  const amounts = presets(view({ pot: 4000, currentBet: 0, legal: { fold: true, check: true, bet: { min: 100, max: 600 } } }), 50);
  expect(amounts.map((p) => p.amount)).toEqual([100, 600, 600, 600]);
});

test("a pot below the minimum clamps up to it", () => {
  const amounts = presets(view({ pot: 100, currentBet: 0, legal: { fold: true, check: true, bet: { min: 200, max: 5000 } } }), 50);
  expect(amounts.map((p) => p.amount)).toEqual([200, 200, 200, 5000]);
});

test("the pot sizings land on the small blind, rounding halves up", () => {
  // Half of 550 is 275, which is 11 small blinds exactly; the pot bet of 550 is 22 of them.
  expect(presets(view({ pot: 550, legal: { fold: true, check: true, bet: { min: 25, max: 5000 } } }), 25).map((p) => p.amount)).toEqual([
    25, 275, 550, 5000,
  ]);
  // Half of 525 is 262.5: 10.5 small blinds, which rounds up to 11, and the pot bet of 525 rounds to 525.
  expect(presets(view({ pot: 525, legal: { fold: true, check: true, bet: { min: 25, max: 5000 } } }), 25).map((p) => p.amount)).toEqual([
    25, 275, 525, 5000,
  ]);
});

test("no legal bet or raise offers nothing to size", () => {
  expect(presets(view({ legal: { fold: true, check: true, call: { to: 200 } } }), 50)).toEqual([]);
});
