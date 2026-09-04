import type { HandState } from "../types.ts";

/**
 * What the table has seen one player do. `dealt` and `voluntary` are hands: how often they entered a
 * pot. `acted` and `aggressive` are decisions on any street: how often they bet or raised rather than
 * called, checked or folded. Two readings off one record, each with its own denominator.
 */
export interface Read {
  dealt: number;
  voluntary: number;
  acted: number;
  aggressive: number;
}

/** The zero value, in one place: `observe` starts a new player from it and the fixtures build on it. */
export function emptyRead(): Read {
  return { dealt: 0, voluntary: 0, acted: 0, aggressive: 0 };
}

/**
 * Every read at the table, by `playerId`. Observations are public and identical for every seat, so
 * there is one record for the whole table; what differs per bot is `attentiveness`, how much of it
 * they use. The hero is keyed like anyone else, because the hero is a player at the table.
 */
export type Reads = Readonly<Record<string, Read>>;

/** What a stranger does. The prior a read starts from and shrinks back toward. */
export const POPULATION_VPIP = 0.3;
/** How often a stranger's decision is a bet or a raise. */
export const PRIOR_AGGRESSION = 0.3;
/**
 * Opportunities of evidence that weigh as much as the prior: hands for the VPIP reading, decisions
 * for the aggression one, since decisions do not come one per hand and each reading counts its own.
 */
export const READ_PRIOR_HANDS = 12;
/** The bar shift at attentiveness 1 for a bettor one whole unit away from the table's own mean. */
export const READ_WEIGHT = 0.3;
/** The same, for the aggression reading. Its own weight, added to the VPIP term and never averaged with it. */
export const AGGRESSION_WEIGHT = 0.3;

/**
 * The next reads, one call over a completed hand, where `afterHand` is called. Every seat the hand
 * dealt in is dealt one more; a seat is voluntary this hand if it called, bet or raised preflop,
 * once however many times it did it. Blinds and checks are not voluntary and postflop action is not
 * counted, so this is the same VPIP the harness measures and the cast bands are written in.
 *
 * Every action on every street is also one decision that seat acted on, and a bet or a raise among
 * them is an aggressive one. Blinds are their own event type, so nothing has to exclude them.
 *
 * It reads only the starting seats and the action events: two hands identical there produce the same
 * reads whatever the hole cards, the deck and the showdown were.
 */
export function observe(reads: Reads, state: HandState): Reads {
  const started = state.events[0];
  if (started?.type !== "handStarted") throw new Error("observe needs a hand that started");

  const voluntary = new Set<number>();
  const acted: number[] = [];
  const aggressive: number[] = [];
  let preflop = true;
  for (const e of state.events) {
    if (e.type === "streetDealt") preflop = false;
    if (e.type !== "action") continue;
    const t = e.action.type;
    if (preflop && (t === "call" || t === "bet" || t === "raise")) voluntary.add(e.seat);
    acted[e.seat] = (acted[e.seat] ?? 0) + 1;
    if (t === "bet" || t === "raise") aggressive[e.seat] = (aggressive[e.seat] ?? 0) + 1;
  }

  // no prototype, so a player id of "__proto__" is recorded as an own property like any other id
  // rather than swallowed by the setter it would otherwise hit
  const next: Record<string, Read> = Object.assign(Object.create(null) as Record<string, Read>, reads);
  started.setup.seats.forEach((seat, i) => {
    const prev = next[seat.playerId] ?? emptyRead();
    next[seat.playerId] = {
      dealt: prev.dealt + 1,
      voluntary: prev.voluntary + (voluntary.has(i) ? 1 : 0),
      acted: prev.acted + (acted[i] ?? 0),
      aggressive: prev.aggressive + (aggressive[i] ?? 0),
    };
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

/**
 * How often this player's decisions are bets and raises, shrunk the same way over decisions rather
 * than hands. A player never seen, and an inherited name, read as the prior.
 */
export function aggressionOf(reads: Reads, playerId: string): number {
  if (!Object.hasOwn(reads, playerId)) return PRIOR_AGGRESSION;
  const read = reads[playerId] as Read;
  return (PRIOR_AGGRESSION * READ_PRIOR_HANDS + read.aggressive) / (READ_PRIOR_HANDS + read.acted);
}
