import { type Card, freshDeck, parseCards } from "../src/cards";
import { apply, dealHand } from "../src/reducer";
import type { Action, HandState, Seat, Setup } from "../src/types";

/** Deck with the given hole cards (two per seat, in seat order) and board on top; the rest follows in order. */
export function rig(holes: string[], board = ""): Card[] {
  const top = [...holes.flatMap(parseCards), ...parseCards(board)];
  if (new Set(top).size !== top.length) throw new Error("duplicate card in rig");
  return [...top, ...freshDeck().filter((c) => !top.includes(c))];
}

export function setup(stacks: number[], button = 0, smallBlind = 50, bigBlind = 100): Setup {
  return { smallBlind, bigBlind, button, seats: stacks.map((stack, i) => ({ playerId: `p${i}`, stack })) };
}

export function start(stacks: number[], holes: string[], board = "", button = 0, sb = 50, bb = 100): HandState {
  return dealHand(setup(stacks, button, sb, bb), rig(holes, board));
}

/** Shorthand actions: f, x, c, b300, r300. */
export function act(s: string): Action {
  if (s === "f") return { type: "fold" };
  if (s === "x") return { type: "check" };
  if (s === "c") return { type: "call" };
  if (s[0] === "b") return { type: "bet", to: Number(s.slice(1)) };
  if (s[0] === "r") return { type: "raise", to: Number(s.slice(1)) };
  throw new Error(`bad action ${s}`);
}

export function play(state: HandState, ...actions: string[]): HandState {
  return actions.reduce((st, a) => apply(st, act(a)), state);
}

export function stacks(state: HandState): number[] {
  return state.seats.map((s) => s.stack);
}

export function seat(index: number, stack: number, handCommitted: number, status: Seat["status"] = "active"): Seat {
  return { index, playerId: `p${index}`, stack, streetCommitted: 0, handCommitted, status, holeCards: [0, 1] };
}
