import { type Card, rank, suit } from "./cards.ts";

export const CATEGORIES = [
  "high card",
  "pair",
  "two pair",
  "three of a kind",
  "straight",
  "flush",
  "full house",
  "four of a kind",
  "straight flush",
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * Comparable strength of a hand: higher wins, equal ties.
 * Layout: category in the top bits, then up to five kickers of 4 bits each, most significant first.
 */
export type HandRank = number;

export function category(r: HandRank): Category {
  return CATEGORIES[r >> 20] as Category;
}

function pack(cat: number, kickers: number[]): HandRank {
  let r = cat << 20;
  for (let i = 0; i < 5; i++) r |= (kickers[i] ?? 0) << (16 - 4 * i);
  return r;
}

/** Exactly five cards. */
export function evaluate5(cards: readonly Card[]): HandRank {
  if (cards.length !== 5) throw new Error("evaluate5 needs 5 cards");
  const counts = new Map<number, number>();
  for (const c of cards) counts.set(rank(c), (counts.get(rank(c)) ?? 0) + 1);
  // ranks ordered by count desc then rank desc
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const ranks = groups.map((g) => g[0]);
  const shape = groups.map((g) => g[1]).join("");

  const flush = cards.every((c) => suit(c) === suit(cards[0] as Card));
  let straightHigh = 0;
  if (groups.length === 5) {
    const hi = ranks[0] as number, lo = ranks[4] as number;
    if (hi - lo === 4) straightHigh = hi;
    else if (hi === 14 && ranks[1] === 5) straightHigh = 5; // wheel
  }

  if (flush && straightHigh) return pack(8, [straightHigh]);
  if (shape === "41") return pack(7, ranks);
  if (shape === "32") return pack(6, ranks);
  if (flush) return pack(5, ranks);
  if (straightHigh) return pack(4, [straightHigh]);
  if (shape === "311") return pack(3, ranks);
  if (shape === "221") return pack(2, ranks);
  if (shape === "2111") return pack(1, ranks);
  return pack(0, ranks);
}

/** Best five of five to seven cards, by enumerating every five-card subset. */
export function evaluate(cards: readonly Card[]): HandRank {
  const n = cards.length;
  if (n < 5 || n > 7) throw new Error(`evaluate needs 5..7 cards, got ${n}`);
  if (n === 5) return evaluate5(cards);
  let best = 0;
  const pick: Card[] = new Array(5);
  const rec = (start: number, depth: number) => {
    if (depth === 5) {
      const r = evaluate5(pick);
      if (r > best) best = r;
      return;
    }
    for (let i = start; i <= n - (5 - depth); i++) {
      pick[depth] = cards[i] as Card;
      rec(i + 1, depth + 1);
    }
  };
  rec(0, 0);
  return best;
}
