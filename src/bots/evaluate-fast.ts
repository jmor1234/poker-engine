import { rank, suit } from "../cards.ts";
import type { Card } from "../cards.ts";
import type { HandRank } from "../evaluate.ts";

/**
 * The bots' fast evaluator: exactly the `HandRank` the engine's `evaluate` returns for the same five,
 * six or seven cards, by counts and bit tricks instead of by enumerating the five-card subsets. The
 * engine keeps its evaluator, which settles real pots and is the oracle here; this one exists because
 * relative strength ranks every opponent combo against the board, thousands of evaluations per
 * decision, on every street.
 *
 * The packing is the engine's `pack` layout, copied rather than imported because it is private there:
 * category in bits 20 and up, then five kickers of four bits each, most significant first.
 */

/** Rank values are 2..14, so a kicker fits in four bits. Kickers left out are zero, as in the engine. */
function pack(cat: number, k0 = 0, k1 = 0): HandRank {
  return (cat << 20) | (k0 << 16) | (k1 << 12);
}

/** Fill kicker slots `from` onward with the `count` highest ranks in `mask`, descending. */
function packTop(r: HandRank, mask: number, from: number, count: number): HandRank {
  let out = r;
  let m = mask;
  for (let slot = from; slot < from + count && m !== 0; slot++) {
    const bit = 31 - Math.clz32(m);
    out |= (bit + 2) << (16 - 4 * slot);
    m &= ~(1 << bit);
  }
  return out;
}

/**
 * The high rank of the best straight in a 13-bit rank mask (bit 0 is a deuce), or 0 for none. Shifting
 * the mask up one and copying the ace down into bit 0 puts the wheel's ace below the deuce, so one AND
 * chain finds every straight including it; the highest set bit of the chain is the straight's low card.
 */
function straightHigh(mask: number): number {
  const m = (mask << 1) | ((mask >> 12) & 1);
  const runs = m & (m >> 1) & (m >> 2) & (m >> 3) & (m >> 4);
  return runs === 0 ? 0 : 31 - Math.clz32(runs) + 5;
}

function without(mask: number, r: number): number {
  return mask & ~(1 << (r - 2));
}

/** Reused across calls: the evaluator is synchronous and never re-enters itself. */
const COUNT = new Int8Array(15);

/** Five to seven cards. The same value as the engine's `evaluate` on the same cards. */
export function evaluateFast(cards: readonly Card[]): HandRank {
  const n = cards.length;
  if (n < 5 || n > 7) throw new Error(`evaluateFast needs 5..7 cards, got ${n}`);
  COUNT.fill(0);
  const suitMask = [0, 0, 0, 0];
  const suitCount = [0, 0, 0, 0];
  let rankMask = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i] as Card;
    const r = rank(c);
    const bit = 1 << (r - 2);
    COUNT[r] = (COUNT[r] as number) + 1;
    suitMask[suit(c)] = (suitMask[suit(c)] as number) | bit;
    suitCount[suit(c)] = (suitCount[suit(c)] as number) + 1;
    rankMask |= bit;
  }

  // No hand of five to seven cards holds both a flush and quads or a full house, so checking the flush
  // first is safe and settles categories 8 and 5 on its own. A flush spends five cards on one suit and
  // leaves at most two over. One suit holds each rank once, so trips of a rank needs two of its three
  // cards from outside the flush suit: with five or six cards at most one card is outside, so there are
  // no trips at all, and with seven the two outside cards can make trips only by spending both, leaving
  // nothing to pair with and no fourth card of that rank anywhere.
  for (let s = 0; s < 4; s++) {
    const fm = suitMask[s] as number;
    if ((suitCount[s] as number) < 5) continue;
    const sf = straightHigh(fm);
    return sf !== 0 ? pack(8, sf) : packTop(pack(5), fm, 0, 5);
  }

  // Ranks by count, best first. Seven cards allow at most one quad, two trips or three pairs, and
  // fewer cards allow fewer, so the slots below cover every hand.
  let quad = 0;
  let trip = 0;
  let trip2 = 0;
  let pair = 0;
  let pair2 = 0;
  for (let r = 14; r >= 2; r--) {
    const n = COUNT[r] as number;
    if (n === 4) quad = r;
    else if (n === 3) {
      if (trip === 0) trip = r;
      else trip2 = r;
    } else if (n === 2) {
      if (pair === 0) pair = r;
      else if (pair2 === 0) pair2 = r;
    }
  }

  if (quad !== 0) return packTop(pack(7, quad), without(rankMask, quad), 1, 1);
  if (trip !== 0 && (trip2 !== 0 || pair !== 0)) return pack(6, trip, Math.max(trip2, pair));

  const straight = straightHigh(rankMask);
  if (straight !== 0) return pack(4, straight);

  if (trip !== 0) return packTop(pack(3, trip), without(rankMask, trip), 1, 2);
  if (pair2 !== 0) return packTop(pack(2, pair, pair2), without(without(rankMask, pair), pair2), 2, 1);
  if (pair !== 0) return packTop(pack(1, pair), without(rankMask, pair), 1, 3);
  return packTop(pack(0), rankMask, 0, 5);
}
