import { type Card, rank, suit } from "../cards.ts";
import type { HandRank } from "../evaluate.ts";
import { evaluateFast } from "./evaluate-fast.ts";
import { POPULATION_VPIP } from "./reads.ts";

/**
 * Relative hand strength: how much of what an opponent's line represents this hand beats on this
 * board. A represented range is a slice of the preflop ordering narrowed by how often that seat has
 * bet, not a board-conditioned range: a bet on a flush board does not say "flush", it says "the top
 * part of what this player would have played". That approximation is the whole model, stated once.
 *
 * `strength` grades against one width per live opponent, `widthOf(bets, read, attentiveness)`, and
 * multiplies the shares: every one of them has to be beaten.
 */

/** Bill Chen's published starting hand score, before scaling. Rounded half up, so 7-2o is -1. */
export function chen(a: Card, b: Card): number {
  const hi = Math.max(rank(a), rank(b));
  const lo = Math.min(rank(a), rank(b));
  const high = ({ 14: 10, 13: 8, 12: 7, 11: 6 } as Record<number, number>)[hi] ?? hi / 2;
  let s = hi === lo ? Math.max(5, high * 2) : high;
  if (suit(a) === suit(b)) s += 2;
  if (hi !== lo) {
    const gap = hi - lo - 1;
    s -= [0, 1, 2, 4][gap] ?? 5;
    if (gap <= 1 && hi < 12) s += 1;
  }
  return Math.round(s);
}

/** The two-card combos there are, C(52, 2). */
export const COMBOS = 1326;

/**
 * Where a combo sits in the preflop ordering, best first: the cumulative count through its class over
 * 1326, so aces are 6/1326 and the worst hands are 1. The ordering is Chen plus the same intra-class
 * tie-break the preflop grade uses, low card and suitedness inside a hundredth of a Chen point, which
 * cuts the seventeen Chen steps into 101 classes: fine enough for a width to move a range by a few
 * combos at a time, and not injective. Hands Chen scores alike with the same low card and the same
 * suitedness stay one class, 2-2 and A-2 offsuit among them; the largest class holds 36 combos.
 *
 * Indexed by both `a * 52 + b` and `b * 52 + a`, so a lookup never has to sort its two cards.
 */
export const PERCENTILE: Float64Array = buildPercentiles();

/**
 * The preflop order key: Chen, with the tie-break inside a hundredth of a point. `strength` grades
 * preflop by this same key over twenty, so the ordering the widths cut and the ordering the bot's own
 * hand is graded on are one formula in one place.
 */
export function orderKey(a: Card, b: Card): number {
  const lo = Math.min(rank(a), rank(b));
  const tie = (((lo - 2) / 12) * 0.9 + (suit(a) === suit(b) ? 0.1 : 0)) / 100;
  return chen(a, b) + tie;
}

function buildPercentiles(): Float64Array {
  const table = new Float64Array(52 * 52);
  const all: { a: Card; b: Card; key: number }[] = [];
  for (let a = 0; a < 52; a++) {
    for (let b = a + 1; b < 52; b++) all.push({ a, b, key: orderKey(a, b) });
  }
  all.sort((x, y) => y.key - x.key);
  // combos on the same key are one class and share the percentile at its end, so ties are not ordered
  // by an accident of the sort
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j < all.length && (all[j] as { key: number }).key === (all[i] as { key: number }).key) j++;
    const p = j / COMBOS;
    for (let k = i; k < j; k++) {
      const { a, b } = all[k] as { a: Card; b: Card };
      table[a * 52 + b] = p;
      table[b * 52 + a] = p;
    }
    i = j;
  }
  return table;
}

/** Where a combo sits in the preflop ordering, in `(0, 1]`. Best first: the lower, the stronger. */
export function percentileOf(a: Card, b: Card): number {
  return PERCENTILE[a * 52 + b] as number;
}

/** One opponent combo on a board: its two cards, what it makes there, and where it sits preflop. */
export interface Combo {
  hi: Card;
  lo: Card;
  rank: HandRank;
  percentile: number;
}

/** Every combo a board leaves, ranked on it, beside the board it is for. `relative` scans it linearly. */
export interface BoardTable {
  board: readonly Card[];
  combos: readonly Combo[];
}

let memoKey: string | undefined;
let memoTable: BoardTable | undefined;

/**
 * Every two-card combo that does not collide with the board, ranked on it. Memoised on the board, one
 * entry, keyed by the sorted cards: a different board is a different key, so a stale table cannot be
 * served and `decide` needs no new argument. The memo is a cache of a pure function of the board.
 */
export function boardTable(board: readonly Card[]): BoardTable {
  if (board.length < 3 || board.length > 5) throw new Error(`boardTable needs 3..5 cards, got ${board.length}`);
  const sorted = [...board].sort((x, y) => x - y);
  const key = sorted.join(",");
  if (memoKey === key && memoTable) return memoTable;

  const dead = new Set(board);
  const combos: Combo[] = [];
  const hand: Card[] = [0, 0, ...board];
  for (let lo = 0; lo < 52; lo++) {
    if (dead.has(lo)) continue;
    for (let hi = lo + 1; hi < 52; hi++) {
      if (dead.has(hi)) continue;
      hand[0] = hi;
      hand[1] = lo;
      combos.push({ hi, lo, rank: evaluateFast(hand), percentile: PERCENTILE[hi * 52 + lo] as number });
    }
  }

  memoKey = key;
  memoTable = { board: sorted, combos };
  return memoTable;
}

/**
 * The share of the range this hand beats: over the combos inside `width` that do not use one of the
 * bot's own cards, the fraction ranking below `holeRank` plus half of those equal. Width 1 is strength
 * against a random hand.
 *
 * An empty filtered set throws rather than returning a number nobody can read. It is an invariant and
 * not a fallback: the narrowest width the model uses is `MIN_WIDTH`, which admits 36 combos, and a
 * board plus two hole cards can remove at most a handful of them.
 */
export function relative(holeRank: HandRank, table: BoardTable, width: number, hole: readonly Card[]): number {
  const a = hole[0];
  const b = hole[1];
  let counted = 0;
  let beaten = 0;
  for (const c of table.combos) {
    if (c.percentile > width) continue;
    if (c.hi === a || c.hi === b || c.lo === a || c.lo === b) continue;
    counted++;
    if (c.rank < holeRank) beaten++;
    else if (c.rank === holeRank) beaten += 0.5;
  }
  if (counted === 0) throw new Error(`no combos inside width ${width} on ${table.board.join(",")}`);
  return beaten / counted;
}

/** Each bet or raise this hand narrows what the seat represents to this much of what it was. */
export const NARROW = 0.6;
/** No line ever represents less than this, so a range is never empty and a bot is never certain. 36 combos. */
export const MIN_WIDTH = 0.03;

/**
 * How wide a range a seat's line represents: narrowed once per bet or raise it has made this hand on
 * any street, preflop included, then scaled by how loose that seat reads to a bot paying attention. A
 * seat that has never bet represents everything it plays, which at a read of the population prior is
 * every hand. No caller or raiser tiers: the count of bets is the line.
 */
export function widthOf(bets: number, read: number, attentiveness: number): number {
  return Math.min(Math.max(NARROW ** bets * looseOf(read, attentiveness), MIN_WIDTH), 1);
}

/** How much a read widens what a seat represents: 1 at the population prior or to a bot paying no attention. */
export function looseOf(read: number, attentiveness: number): number {
  return 1 + attentiveness * (read / POPULATION_VPIP - 1);
}

/**
 * Preflop, the range a re-raise represents, by the raises in the hand: a 3-bet the top tenth of the
 * ordering, a 4-bet the top twentieth, a 5-bet or more the top 0.04 (AA through AKo and AJs, 52
 * combos). The real-world shape, and deliberately not `NARROW ** bets`: postflop a seat that 4-bet
 * still reads `widthOf`'s wider range, a known seam (docs/bots-design.md section C, rule 4).
 */
export const RERAISE_WIDTH: readonly number[] = [0.1, 0.05, 0.04];
/** No re-raise reads wider than this, however loose the raiser: the widest column of the equity table. */
export const RERAISE_MAX_WIDTH = 0.4;

/** The width rule 4 grades against: the raise level's range, widened by the raiser's read. */
export function reraiseWidth(raises: number, read: number, attentiveness: number): number {
  const base = RERAISE_WIDTH[Math.min(raises, 4) - 2] as number;
  return Math.min(Math.max(base * looseOf(read, attentiveness), MIN_WIDTH), RERAISE_MAX_WIDTH);
}
