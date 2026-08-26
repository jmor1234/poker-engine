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
    legal: legalActions(state),
  };
}
