import type { Cents, Event, PlayerView } from "../../src/types";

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

/** One button on the sizing panel: what it is called, and the street total it sets. */
export interface Preset {
  name: string;
  amount: Cents;
}

/**
 * The four amounts the sizing panel offers, as street totals, from what the acting seat can see. Min and All-In are
 * the ends of the legal range and are used as they stand; the two pot sizings are the standard raise, `currentBet +
 * (pot + toCall)`, and half of that second term. The one formula covers the unopened case as well, where `currentBet`
 * and `toCall` are both zero and a pot bet is the pot.
 *
 * `view.pot` already counts the bet being faced, so `pot + toCall` is the pot as it would stand once the call is made.
 * Each pot sizing is rounded to the nearest small blind, half up, and then clamped into the legal range, in that
 * order, so what comes back is always an amount the reducer will take. Two presets can land on the same amount (a
 * short stack clamps Pot and All-In together); the panel still shows all four.
 */
export function presets(view: PlayerView, smallBlind: Cents): Preset[] {
  const range = view.legal.raise ?? view.legal.bet;
  if (!range) return [];
  const committed = view.seats[view.seat]?.streetCommitted ?? 0;
  const toCall = Math.max((view.legal.call?.to ?? 0) - committed, 0);
  const fit = (amount: number) => Math.min(Math.max(Math.round(amount / smallBlind) * smallBlind, range.min), range.max);
  return [
    { name: "Min", amount: range.min },
    { name: "½ Pot", amount: fit(view.currentBet + (view.pot + toCall) / 2) },
    { name: "Pot", amount: fit(view.currentBet + view.pot + toCall) },
    { name: "All-In", amount: range.max },
  ];
}
