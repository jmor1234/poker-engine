import type { Cents, Event } from "../../src/types";

/** What a seat's bet pill says: the move, and the amount that move reads as. */
export interface Move {
  label: string;
  amount: Cents;
}

const LABELS: Record<string, string> = { bet: "BET", raise: "RAISE", call: "CALL", check: "CHECK", fold: "FOLD" };

/**
 * The seat's last move on the street being played, for the pill beside it, or null when it has not acted this street.
 * One scan: a `streetDealt` clears what came before it, and the last `blindPosted` or `action` by the seat wins.
 *
 * A bet or a raise reads as its street total, `action.to`, because that is the number a poker player reads a raise as:
 * a big blind who raises to $6 says "raise to $6", not "$5". Everything else reads as the chips it put in, the event's
 * own `amount` (the reducer writes the delta `commit` returned): a call shows what it called, a blind what it posted,
 * a check and a fold nothing. The blinds are named by order: the reducer posts the small blind first, so the hand's
 * first `blindPosted` is SB and the second is BB.
 */
export function lastMove(events: readonly Event[], seat: number): Move | null {
  let found: Move | null = null;
  let blinds = 0;
  for (const e of events) {
    if (e.type === "streetDealt") {
      found = null;
    } else if (e.type === "blindPosted") {
      blinds += 1;
      if (e.seat === seat) found = { label: blinds === 1 ? "SB" : "BB", amount: e.amount };
    } else if (e.type === "action" && e.seat === seat) {
      const total = e.action.type === "bet" || e.action.type === "raise" ? e.action.to : undefined;
      found = { label: LABELS[e.action.type] ?? "", amount: total ?? e.amount };
    }
  }
  return found;
}

/**
 * A character's colour, from its id alone, so a face is the same colour in every hand and on every device. The seat
 * renders it as `hsl(hue 45% 38%)` behind the initial; this is the placeholder that the avatar art replaces.
 */
export function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}
