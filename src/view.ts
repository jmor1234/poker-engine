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
    aggressor: aggressorOf(state),
    bets: betsOf(state),
    legal: legalActions(state),
  };
}

/**
 * The seat of the last bet or raise on the street being played, `undefined` when nobody has bet it.
 * Derived from the events, so nothing is stored and replay is untouched: the last `streetDealt` opens
 * the street being played, and preflop that is the hand's start. Blinds are not aggression, and they
 * are their own event type rather than actions, so nothing has to exclude them.
 */
/**
 * How many bets and raises each seat has made this hand, on every street, preflop included. Derived
 * from the same events the aggressor is, so nothing is stored: it is the line a seat has shown, which
 * is what says how narrow a range that seat represents. Blinds are their own event type and are not
 * aggression, so nothing has to exclude them.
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

function aggressorOf(state: HandState): number | undefined {
  let aggressor: number | undefined;
  for (const e of state.events) {
    if (e.type === "streetDealt") aggressor = undefined;
    else if (e.type === "action" && (e.action.type === "bet" || e.action.type === "raise")) aggressor = e.seat;
  }
  return aggressor;
}
