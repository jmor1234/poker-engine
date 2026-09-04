import { legalActions, seatAt } from "./rules.ts";
import type { HandState, PlayerView } from "./types.ts";

/** What the seat can see. Only valid for the acting seat, since legal actions are part of the view. */
export function playerView(state: HandState, seat: number): PlayerView {
  if (seat !== state.toAct) throw new Error(`seat ${seat} is not to act`);
  const me = seatAt(state, seat);
  return {
    seat,
    holeCards: [...me.holeCards],
    board: [...state.board],
    street: state.street,
    seats: state.seats.map((s) => ({
      index: s.index,
      playerId: s.playerId,
      stack: s.stack,
      streetCommitted: s.streetCommitted,
      handCommitted: s.handCommitted,
      status: s.status,
    })),
    button: state.button,
    bigBlind: state.bigBlind,
    pot: state.seats.reduce((t, s) => t + s.handCommitted, 0),
    currentBet: state.currentBet,
    bets: betsOf(state),
    legal: legalActions(state),
  };
}

/**
 * How many bets and raises each seat has made this hand, on every street, preflop included. Derived
 * from the events, so nothing is stored: it is the line a seat has shown, which is what says how
 * narrow a range that seat represents. Blinds are their own event type and are not aggression, so
 * nothing has to exclude them.
 */
function betsOf(state: HandState): number[] {
  const bets = state.seats.map(() => 0);
  for (const e of state.events) {
    if (e.type === "action" && (e.action.type === "bet" || e.action.type === "raise")) {
      bets[e.seat] = (bets[e.seat] as number) + 1;
    }
  }
  return bets;
}
