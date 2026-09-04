import type { HandState } from "../types.ts";

/**
 * What the table has seen one player do. `dealt` and `voluntary` are hands: how often they entered a
 * pot. `acted` and `aggressive` are decisions on any street where the player stayed in the hand, put
 * money in or checked: how often they bet or raised rather than called or checked. Folds are not
 * decisions here, so a tight player's preflop folds cannot drown the reading. `pressured` and
 * `folded` are the decisions taken with someone else's bet standing, folds included, and the folds
 * among them. Three readings off one record, each with its own denominator.
 */
export interface Read {
  dealt: number;
  voluntary: number;
  acted: number;
  aggressive: number;
  pressured: number;
  folded: number;
}

/** The zero value, in one place: `observe` starts a new player from it and the fixtures build on it. */
export function emptyRead(): Read {
  return { dealt: 0, voluntary: 0, acted: 0, aggressive: 0, pressured: 0, folded: 0 };
}

/**
 * Every read at the table, by `playerId`. Observations are public and identical for every seat, so
 * there is one record for the whole table; what differs per bot is `attentiveness`, how much of it
 * they use. The hero is keyed like anyone else, because the hero is a player at the table.
 */
export type Reads = Readonly<Record<string, Read>>;

/** What a stranger does. The prior a read starts from and shrinks back toward. */
export const POPULATION_VPIP = 0.3;
/**
 * How often a stranger's decision is a bet or a raise. Measured once on this game's own population
 * (2026-09-04, commit eb73c26, 3000 hands on seed 1, the mean over a room's five bots, by a scratch
 * script that is not in the repo): 0.32 at the Kitchen and 0.64 at the Nosebleeds, rounded mean. A cast
 * retune should re-measure it the same way; every use is relative, so being off slows a read and
 * does not point it anywhere.
 */
export const PRIOR_AGGRESSION = 0.5;
/** How often a stranger folds when somebody else's bet is standing. Measured once the same way: 0.57 and 0.73, rounded up. */
export const PRIOR_FOLD = 0.7;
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
 * How far the fold read moves a bot's own bluff frequency, at attentiveness 1, for a live field one
 * whole unit away from the table's mean. At 1 a field that folds a full unit more than the room
 * reaches the upper clamp, and a realistic spread of a few tenths moves the scale by a few tenths.
 */
export const BLUFF_READ_WEIGHT = 1;

/**
 * The next reads, one call over a completed hand, where `afterHand` is called. Every seat the hand
 * dealt in is dealt one more; a seat is voluntary this hand if it called, bet or raised preflop,
 * once however many times it did it. Blinds and checks are not voluntary and postflop action is not
 * counted, so this is the same VPIP the harness measures and the cast bands are written in.
 *
 * An action on any street where the seat stayed in the hand, a call, a bet, a raise or a check, is
 * also one decision that seat `acted` on, and a bet or a raise among them is an aggressive one. A
 * fold is not one: counted, it would make the denominator of a tight player mostly preflop folds and
 * the reading little more than one minus their fold rate, which is the VPIP reading again. Blinds
 * are their own event type, so nothing has to exclude them.
 *
 * A decision taken while somebody else's bet or raise stands on the street is a pressured one, and a
 * fold among those is a fold to pressure. The aggressor is tracked exactly as the view derives it,
 * reset by each `streetDealt`, so a limped preflop pot and a checked-round street put nobody under
 * pressure and the blinds never make one.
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
  const pressured: number[] = [];
  const folded: number[] = [];
  let preflop = true;
  let aggressor: number | undefined;
  for (const e of state.events) {
    if (e.type === "streetDealt") {
      preflop = false;
      aggressor = undefined;
    }
    if (e.type !== "action") continue;
    const t = e.action.type;
    if (preflop && (t === "call" || t === "bet" || t === "raise")) voluntary.add(e.seat);
    if (t !== "fold") acted[e.seat] = (acted[e.seat] ?? 0) + 1;
    if (t === "bet" || t === "raise") aggressive[e.seat] = (aggressive[e.seat] ?? 0) + 1;
    if (aggressor !== undefined && aggressor !== e.seat) {
      pressured[e.seat] = (pressured[e.seat] ?? 0) + 1;
      if (t === "fold") folded[e.seat] = (folded[e.seat] ?? 0) + 1;
    }
    if (t === "bet" || t === "raise") aggressor = e.seat;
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
      pressured: prev.pressured + (pressured[i] ?? 0),
      folded: prev.folded + (folded[i] ?? 0),
    };
  });
  return next;
}

/**
 * The one shrinkage every reading is: `hits` over `chances`, with the prior counted as `priorWeight`
 * chances of its own, so a reading starts at the prior and is pulled to what the player does as the
 * evidence outgrows it. A player never seen has no record and reads the prior exactly, and so does an
 * inherited property name, which is nobody: the lookup is `Object.hasOwn`.
 */
function shrink(reads: Reads, playerId: string, prior: number, priorWeight: number, hits: keyof Read, chances: keyof Read): number {
  if (!Object.hasOwn(reads, playerId)) return prior;
  const read = reads[playerId] as Read;
  return (prior * priorWeight + read[hits]) / (priorWeight + read[chances]);
}

/**
 * How often this player enters a pot, shrunk toward the population prior by `READ_PRIOR_HANDS` hands
 * of it: a read forms over a dozen hands and firms up over fifty. A player never seen reads as the
 * prior, and so do inherited property names, which are nobody.
 */
export function vpipOf(reads: Reads, playerId: string): number {
  return shrink(reads, playerId, POPULATION_VPIP, READ_PRIOR_HANDS, "voluntary", "dealt");
}

/**
 * Bets and raises over the decisions where the player stayed in the hand, the standard aggression
 * frequency, shrunk the same way over decisions rather than hands. A player never seen, and an
 * inherited name, read as the prior.
 */
export function aggressionOf(reads: Reads, playerId: string): number {
  return shrink(reads, playerId, PRIOR_AGGRESSION, READ_PRIOR_HANDS, "aggressive", "acted");
}

/**
 * How often this player gives up when a bet is standing, shrunk the same way over the spots they were
 * put to that decision in. A player never seen, and an inherited name, read as the prior.
 */
export function foldToPressureOf(reads: Reads, playerId: string): number {
  return shrink(reads, playerId, PRIOR_FOLD, READ_PRIOR_HANDS, "folded", "pressured");
}
