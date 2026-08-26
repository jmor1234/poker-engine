import type { Cents, Seat } from "./types.ts";

export interface Pot {
  amount: Cents;
  eligible: number[];
}

/**
 * Return the uncalled portion of the largest commitment to its owner.
 * Mutates stack and handCommitted of that seat. Returns the refund, or undefined if nothing was uncalled.
 */
export function refundUncalled(seats: Seat[]): { seat: number; amount: Cents } | undefined {
  let max = 0, second = 0, owner: Seat | undefined;
  for (const s of seats) {
    if (s.handCommitted > max) {
      second = max;
      max = s.handCommitted;
      owner = s;
    } else if (s.handCommitted > second) second = s.handCommitted;
  }
  if (!owner || max === second) return undefined;
  const amount = max - second;
  owner.stack += amount;
  owner.handCommitted -= amount;
  if (owner.status === "allIn") owner.status = "active";
  return { seat: owner.index, amount };
}

/** Layer pots from handCommitted. Call after refundUncalled. Adjacent layers with the same eligible set merge. */
export function buildPots(seats: Seat[]): Pot[] {
  const levels = [...new Set(seats.map((s) => s.handCommitted).filter((c) => c > 0))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const s of seats) amount += Math.max(0, Math.min(s.handCommitted, level) - prev);
    const live = seats.filter((s) => s.status !== "folded");
    let eligible = live.filter((s) => s.handCommitted >= level).map((s) => s.index);
    // Folders committed more than anyone still in: that money is dead and goes to the highest contested layer.
    if (eligible.length === 0) eligible = pots.length ? (pots[pots.length - 1] as Pot).eligible : live.map((s) => s.index);
    const last = pots[pots.length - 1];
    if (last && sameSet(last.eligible, eligible)) last.amount += amount;
    else pots.push({ amount, eligible });
    prev = level;
  }
  if (pots.length === 0) throw new Error("no chips in pot");
  return pots;
}

export interface Award {
  pot: number;
  seat: number;
  amount: Cents;
}

/**
 * Split each pot among its best eligible seats. `strength(seat)` must be defined for every eligible seat.
 * Odd cents go to the first winner left of the button.
 */
export function awardPots(pots: Pot[], strength: (seat: number) => number, button: number, seatCount: number): Award[] {
  const awards: Award[] = [];
  pots.forEach((pot, potIndex) => {
    let best = -Infinity;
    for (const s of pot.eligible) best = Math.max(best, strength(s));
    const winners = pot.eligible
      .filter((s) => strength(s) === best)
      .sort((a, b) => clockwise(a, button, seatCount) - clockwise(b, button, seatCount));
    const share = Math.floor(pot.amount / winners.length);
    let remainder = pot.amount - share * winners.length;
    for (const seat of winners) {
      const extra = remainder > 0 ? 1 : 0;
      remainder -= extra;
      awards.push({ pot: potIndex, seat, amount: share + extra });
    }
  });
  return awards;
}

function clockwise(seat: number, button: number, n: number): number {
  return (seat - button - 1 + n) % n;
}

function sameSet(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
