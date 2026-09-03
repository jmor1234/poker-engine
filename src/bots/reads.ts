import type { HandState } from "../types.ts";

/** How often one player has voluntarily entered a pot, over the hands they were dealt in this sitting. */
export interface Read {
  dealt: number;
  voluntary: number;
}

/**
 * Every read at the table, by `playerId`. Observations are public and identical for every seat, so
 * there is one record for the whole table; what differs per bot is `attentiveness`, how much of it
 * they use. The hero is keyed like anyone else, because the hero is a player at the table.
 */
export type Reads = Readonly<Record<string, Read>>;

/** What a stranger does. The prior a read starts from and shrinks back toward. */
export const POPULATION_VPIP = 0.3;
/** Hands of evidence that weigh as much as the prior. */
export const READ_PRIOR_HANDS = 12;
/** The bar shift at attentiveness 1 for a bettor one whole unit away from the table's own mean. */
export const READ_WEIGHT = 0.3;

/**
 * The next reads, one call over a completed hand, where `afterHand` is called. Every seat the hand
 * dealt in is dealt one more; a seat is voluntary this hand if it called, bet or raised preflop,
 * once however many times it did it. Blinds and checks are not voluntary and postflop action is not
 * counted, so this is the same VPIP the harness measures and the cast bands are written in.
 *
 * It reads only the starting seats and the preflop action events: two hands identical there produce
 * the same reads whatever the hole cards, the deck and the showdown were.
 */
export function observe(reads: Reads, state: HandState): Reads {
  const started = state.events[0];
  if (started?.type !== "handStarted") throw new Error("observe needs a hand that started");

  const voluntary = new Set<number>();
  for (const e of state.events) {
    if (e.type === "streetDealt") break;
    if (e.type !== "action") continue;
    const t = e.action.type;
    if (t === "call" || t === "bet" || t === "raise") voluntary.add(e.seat);
  }

  // no prototype, so a player id of "__proto__" is recorded as an own property like any other id
  // rather than swallowed by the setter it would otherwise hit
  const next: Record<string, Read> = Object.assign(Object.create(null) as Record<string, Read>, reads);
  started.setup.seats.forEach((seat, i) => {
    const prev = next[seat.playerId] ?? { dealt: 0, voluntary: 0 };
    next[seat.playerId] = { dealt: prev.dealt + 1, voluntary: prev.voluntary + (voluntary.has(i) ? 1 : 0) };
  });
  return next;
}

/**
 * How often this player enters a pot, shrunk toward the population prior by `READ_PRIOR_HANDS` hands
 * of it: a read forms over a dozen hands and firms up over fifty. A player never seen reads as the
 * prior, and so do inherited property names, which are nobody.
 */
export function vpipOf(reads: Reads, playerId: string): number {
  if (!Object.hasOwn(reads, playerId)) return POPULATION_VPIP;
  const read = reads[playerId] as Read;
  return (POPULATION_VPIP * READ_PRIOR_HANDS + read.voluntary) / (READ_PRIOR_HANDS + read.dealt);
}
