import { career, dollars, narrate, narrateLive, seatNames } from "../src/history";
import type { SessionHandRecord } from "../src/table";
import { rig, setup } from "./helpers";
import { dealHand, apply } from "../src/reducer";
import type { Action, HandState } from "../src/types";

const NAMES = ["You", "Gus", "Nadia"];

/** button seat 0, seat 1 small blind, seat 2 big blind, 3-handed so the button acts first preflop. */
function record(handIndex: number, holes: string[], board: string, actions: Action[]): SessionHandRecord {
  let state = dealHand(setup([500_000, 500_000, 500_000], 0, 50, 100), rig(holes, board));
  for (const a of actions) state = apply(state, a);
  const started = state.events[0];
  if (started?.type !== "handStarted") throw new Error("no handStarted event");
  return { tableId: "kitchen", sessionId: "s1", handIndex, setup: started.setup, seed: 1, events: state.events };
}

test("narrate: header, blinds, dealt, a street's actions, showdown and the result line", () => {
  const raise: Action = { type: "raise", to: 300 };
  const call: Action = { type: "call" };
  const fold: Action = { type: "fold" };
  const bet: Action = { type: "bet", to: 200 };
  const check: Action = { type: "check" };
  const r = record(
    11,
    ["As Ad", "Kc Kd", "7h 2c"],
    "Qs 4d 9c 2h 6d",
    [raise, call, fold, bet, call, check, check, check, check],
  );

  expect(narrate(r, NAMES)).toEqual([
    "Hand 12, The Kitchen Table ($0.50 / $1.00), button seat 0",
    "Seat 0: You ($5,000.00)",
    "Seat 1: Gus ($5,000.00)",
    "Seat 2: Nadia ($5,000.00)",
    "Gus posts small blind $0.50",
    "Nadia posts big blind $1.00",
    "Dealt to You: A♠ A♦",
    "Dealt to Gus: K♣ K♦",
    "Dealt to Nadia: 7♥ 2♣",
    "Preflop: You raise to $3.00, Gus calls $2.50, Nadia folds",
    "Flop: Q♠ 4♦ 9♣",
    "Gus bets $2.00, You call $2.00",
    "Turn: Q♠ 4♦ 9♣ 2♥",
    "Gus checks, You check",
    "River: Q♠ 4♦ 9♣ 2♥ 6♦",
    "Gus checks, You check",
    "Showdown: You show A♠ A♦ (pair), Gus shows K♣ K♦ (pair)",
    "You win pot $11.00",
    "Result: You +$6.00, Gus -$5.00, Nadia -$1.00",
  ]);
});

test("narrate: the header line carries the saved time when the record has one, and is unchanged without it", () => {
  const r = record(0, ["2c 3d", "4h 5s", "6c 7d"], "", [{ type: "raise", to: 1_000 }, { type: "fold" }, { type: "fold" }]);
  expect(narrate(r, NAMES)[0]).toBe("Hand 1, The Kitchen Table ($0.50 / $1.00), button seat 0");
  const withTime: SessionHandRecord = { ...r, savedAt: 1_789_480_650_000 };
  expect(narrate(withTime, NAMES)[0]).toBe("Hand 1, The Kitchen Table ($0.50 / $1.00), button seat 0, 2026-09-15 13:57 UTC");
});

test("narrate: a hand that ends preflop with everyone folding to a raise, no showdown, uncalled returned", () => {
  const raise: Action = { type: "raise", to: 1_000 };
  const fold: Action = { type: "fold" };
  const r = record(0, ["2c 3d", "4h 5s", "6c 7d"], "", [raise, fold, fold]);

  expect(narrate(r, NAMES)).toEqual([
    "Hand 1, The Kitchen Table ($0.50 / $1.00), button seat 0",
    "Seat 0: You ($5,000.00)",
    "Seat 1: Gus ($5,000.00)",
    "Seat 2: Nadia ($5,000.00)",
    "Gus posts small blind $0.50",
    "Nadia posts big blind $1.00",
    "Dealt to You: 2♣ 3♦",
    "Dealt to Gus: 4♥ 5♠",
    "Dealt to Nadia: 6♣ 7♦",
    "Preflop: You raise to $10.00, Gus folds, Nadia folds",
    "Uncalled $9.00 returned to You",
    "You win pot $2.50",
    "Result: You +$1.50, Gus -$0.50, Nadia -$1.00",
  ]);
});

/** A live `HandState` carrying a handId, the shape `table.ts` writes (`<sessionId>#<index>`), which `narrateLive` needs. */
function liveState(handId: string, holes: string[], board: string, actions: Action[]): HandState {
  let state = dealHand({ ...setup([500_000, 500_000, 500_000], 0, 50, 100), handId }, rig(holes, board));
  for (const a of actions) state = apply(state, a);
  return state;
}

test("narrateLive: mid-hand, a bot's cards never appear, and the hand ends with a Pot line", () => {
  const raise: Action = { type: "raise", to: 300 };
  const call: Action = { type: "call" };
  const fold: Action = { type: "fold" };
  const bet: Action = { type: "bet", to: 200 };
  const state = liveState("s1#11", ["As Ad", "Kc Kd", "7h 2c"], "Qs 4d 9c 2h 6d", [raise, call, fold, bet]);

  expect(narrateLive(state, NAMES, "The Kitchen Table")).toEqual([
    "Hand 12, The Kitchen Table ($0.50 / $1.00), button seat 0",
    "Seat 0: You ($5,000.00)",
    "Seat 1: Gus ($5,000.00)",
    "Seat 2: Nadia ($5,000.00)",
    "Gus posts small blind $0.50",
    "Nadia posts big blind $1.00",
    "Dealt to You: A♠ A♦",
    "Preflop: You raise to $3.00, Gus calls $2.50, Nadia folds",
    "Flop: Q♠ 4♦ 9♣",
    "Gus bets $2.00",
    "Pot $9.00",
  ]);
});

test("narrateLive: a completed hand matches narrate's own text, minus the bots' hole cards and the saved-time header", () => {
  const raise: Action = { type: "raise", to: 1_000 };
  const fold: Action = { type: "fold" };
  const state = liveState("s1#0", ["2c 3d", "4h 5s", "6c 7d"], "", [raise, fold, fold]);

  expect(narrateLive(state, NAMES, "The Kitchen Table")).toEqual([
    "Hand 1, The Kitchen Table ($0.50 / $1.00), button seat 0",
    "Seat 0: You ($5,000.00)",
    "Seat 1: Gus ($5,000.00)",
    "Seat 2: Nadia ($5,000.00)",
    "Gus posts small blind $0.50",
    "Nadia posts big blind $1.00",
    "Dealt to You: 2♣ 3♦",
    "Preflop: You raise to $10.00, Gus folds, Nadia folds",
    "Uncalled $9.00 returned to You",
    "You win pot $2.50",
    "Result: You +$1.50, Gus -$0.50, Nadia -$1.00",
  ]);
});

test("seatNames: seat 0 is You, a cast id resolves to its name, an unknown id falls back to itself", () => {
  const r: SessionHandRecord = {
    tableId: "kitchen",
    sessionId: "s1",
    handIndex: 0,
    setup: { smallBlind: 50, bigBlind: 100, button: 0, seats: [{ playerId: "u1", stack: 5_000 }, { playerId: "bot-mel", stack: 5_000 }, { playerId: "nobody", stack: 5_000 }] },
    seed: 1,
    events: [],
  };
  expect(seatNames(r)).toEqual(["You", "Mel", "nobody"]);
});

test("dollars: zero, cents, and thousands", () => {
  expect(dollars(0)).toBe("$0.00");
  expect(dollars(250)).toBe("$2.50");
  expect(dollars(1_234_567)).toBe("$12,345.67");
});

test("career: rooms and sessions, one closed and one open, net counted for closed sessions only", () => {
  const ledger = [
    { userId: "u1", kind: "buyIn" as const, amount: -10_000, at: 1_000, key: "s1:join", sessionId: "s1", tableId: "kitchen" },
    { userId: "u1", kind: "cashOut" as const, amount: 10_600, at: 2_000, key: "s1:leave", sessionId: "s1" },
    { userId: "u1", kind: "buyIn" as const, amount: -20_000, at: 1_500, key: "s2:join", sessionId: "s2", tableId: "backroom" },
  ];
  const tallies = [
    { sessionId: "s1", hands: 2, won: 1, lost: 1, net: 200 },
    { sessionId: "s2", hands: 1, won: 1, lost: 0, net: 300 },
  ];

  expect(career(ledger, tallies)).toEqual({
    sessions: [
      { sessionId: "s1", tableId: "kitchen", startedAt: 1_000, hands: 2, won: 1, lost: 1, net: 600, open: false },
      { sessionId: "s2", tableId: "backroom", startedAt: 1_500, hands: 1, won: 1, lost: 0, net: -20_000, open: true },
    ],
    rooms: [
      { tableId: "kitchen", sessions: 1, hands: 2, won: 1, lost: 1, net: 600 },
      { tableId: "backroom", sessions: 1, hands: 1, won: 1, lost: 0, net: 0 },
    ],
  });
});

test("career: a tournament is a room of its own, after the cash rooms, its net the prize less the buy-in", () => {
  const ledger = [
    { userId: "u1", kind: "buyIn" as const, amount: -1_500_000, at: 1_000, key: "t1:join", sessionId: "t1", tableId: "sng-nosebleeds" },
    { userId: "u1", kind: "cashOut" as const, amount: 9_000_000, at: 2_000, key: "t1:leave", sessionId: "t1" },
    { userId: "u1", kind: "buyIn" as const, amount: -10_000, at: 3_000, key: "s1:join", sessionId: "s1", tableId: "kitchen" },
    { userId: "u1", kind: "cashOut" as const, amount: 9_000, at: 4_000, key: "s1:leave", sessionId: "s1" },
  ];
  const tallies = [{ sessionId: "t1", hands: 114, won: 40, lost: 30, net: 7_500_000 }];
  // the room order is the table list's: every cash room, then the tournaments; the tournament's net is 90,000 - 15,000
  expect(career(ledger, tallies).rooms).toEqual([
    { tableId: "kitchen", sessions: 1, hands: 0, won: 0, lost: 0, net: -1_000 },
    { tableId: "sng-nosebleeds", sessions: 1, hands: 114, won: 40, lost: 30, net: 7_500_000 },
  ]);
});
