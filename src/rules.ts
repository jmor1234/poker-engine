import type { Action, HandState, LegalActions, Seat } from "./types.ts";

export function seatAt(state: HandState, i: number): Seat {
  const s = state.seats[i];
  if (!s) throw new Error(`no seat ${i}`);
  return s;
}

/** The sole authority on what the acting player may do. */
export function legalActions(state: HandState): LegalActions {
  if (state.street === "complete") throw new Error("hand is complete");
  const actor = seatAt(state, state.toAct);
  if (actor.status !== "active") throw new Error(`seat ${actor.index} cannot act`);
  const toCall = state.currentBet - actor.streetCommitted;
  const allInTo = actor.streetCommitted + actor.stack;
  const legal: LegalActions = { fold: true, check: toCall === 0 };

  if (toCall > 0) legal.call = { to: Math.min(state.currentBet, allInTo) };

  // With nobody left who could call, a bet or raise would only be refunded.
  const opponentsCanAct = state.seats.some((s) => s.index !== actor.index && s.status === "active");
  if (!opponentsCanAct) return legal;

  if (state.currentBet === 0) {
    legal.bet = { min: Math.min(state.bigBlind, allInTo), max: allInTo };
  } else if (allInTo > state.currentBet && !state.acted[actor.index]) {
    const fullRaise = state.currentBet + state.minRaiseIncrement;
    legal.raise = { min: Math.min(fullRaise, allInTo), max: allInTo };
  }
  return legal;
}

export function isLegal(legal: LegalActions, action: Action): boolean {
  switch (action.type) {
    case "fold":
      return legal.fold;
    case "check":
      return legal.check;
    case "call":
      return legal.call !== undefined;
    case "bet":
      return legal.bet !== undefined && inRange(action.to, legal.bet);
    case "raise":
      return legal.raise !== undefined && inRange(action.to, legal.raise);
  }
}

function inRange(to: number, r: { min: number; max: number }): boolean {
  return Number.isInteger(to) && to >= r.min && to <= r.max;
}
