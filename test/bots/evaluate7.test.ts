import { evaluate7 } from "../../src/bots/evaluate7";
import { parseCards } from "../../src/cards";
import { CATEGORIES, category, evaluate } from "../../src/evaluate";
import { seededRng, shuffle } from "../../src/rng";

/**
 * The oracle is the engine's `evaluate`, which enumerates the subsets and is itself checked against the
 * published 7,462 equivalence classes. Bit-for-bit equality is the whole contract: the bots compare the
 * two evaluators' numbers to each other and to nothing else.
 */

const ev7 = (s: string) => evaluate7(parseCards(s));

const FULL = Array.from({ length: 52 }, (_, i) => i);

/** The 26 cards of two suits the rng picks, so nothing rests on suit symmetry. Flushes abound. */
function twoSuits(rng: ReturnType<typeof seededRng>): number[] {
  const a = rng.int(4);
  const b = (a + 1 + rng.int(3)) % 4;
  return FULL.filter((c) => (c & 3) === a || (c & 3) === b);
}

/** The 20 cards of five ranks the rng picks. Quads and full houses abound. */
function fiveRanks(rng: ReturnType<typeof seededRng>): number[] {
  const ranks = shuffle([...Array(13).keys()], rng).slice(0, 5);
  return FULL.filter((c) => ranks.includes(c >> 2));
}

test("one hand per category, packed exactly as the engine packs it", () => {
  const perCategory = [
    ["high card", "Kc 9d 7h 6s 5c 3d 2h"],
    ["pair", "9c 9d 7h 6s 5c 3d 2h"],
    ["two pair", "9c 9d 6h 6s 5c 3d 2h"],
    ["three of a kind", "9c 9d 9h 6s 5c 3d 2h"],
    ["straight", "9c 8d 7h 6s 5c 3d 2h"],
    ["flush", "Kh 9h 7h 4h 2h 3d 5c"],
    ["full house", "9c 9d 9h 2s 2c 5d 7h"],
    ["four of a kind", "9c 9d 9h 9s 2c 5d 7h"],
    ["straight flush", "As Ks Qs Js Ts 2c 3d"],
  ] as const;
  for (const [name, hand] of perCategory) {
    expect(category(ev7(hand)), hand).toBe(name);
    expect(ev7(hand), hand).toBe(evaluate(parseCards(hand)));
  }
  expect(perCategory.map((c) => c[0])).toEqual([...CATEGORIES]);
});

test("the edge cases a subset enumeration gets right for free", () => {
  const edges = [
    // wheel straight flush, and the ace that also makes a higher non-straight flush
    "5d 4d 3d 2d Ad 9d Kc",
    // ace-high straight, ace both ends
    "Ah Kd Qc Js Th 5d 2c",
    // quads with a board kicker above the hole cards
    "7c 7d 7h 7s Ac 3d 2h",
    // two trips on the board: the higher trips plus a pair from the lower
    "9c 9d 9h 4s 4c 4d Kh",
    // six suited cards: only the top five count
    "Ah Kh Qh 9h 7h 3h 2c",
    // a straight with a pair present
    "9c 8d 7h 6s 5c 5d 2h",
    // three pairs: the best two count and the third pair's rank can be the kicker
    "Kc Kd 9h 9s 5c 5d 2h",
    // a board that plays: the hole cards never enter the best five
    "2c 3d Th Jd Qc Kh As",
    // a straight flush and quads cannot coexist, but a straight flush over a lower straight can
    "9h 8h 7h 6h 5h 4c 3d",
    // the wheel where the ace is also the high card of nothing
    "Ac 2d 3h 4s 5c Kd Qh",
  ];
  for (const hand of edges) expect(ev7(hand), hand).toBe(evaluate(parseCards(hand)));
});

test("only seven cards", () => {
  for (const hand of ["", "As Ks Qs Js Ts", "As Ks Qs Js Ts 9s", "As Ks Qs Js Ts 9s 8s 7s"]) {
    expect(() => ev7(hand)).toThrow(/needs 7 cards/);
  }
});

/**
 * A full deck deals a straight flush once in 3,215 hands and quads once in 595, so 200,000 random
 * hands would leave the rarest categories on a few dozen samples and coverage would be luck. A third
 * of the hands come from a narrowed deck instead: two suits, where flushes abound, or five ranks,
 * where quads do. Each is still a uniform draw the engine settles the same way, and what one deck
 * makes rare another floods.
 */
test("200,000 random seven-card hands match the engine bit for bit, every category covered", () => {
  const rng = seededRng(20260904);
  const seen = new Array<number>(9).fill(0);
  for (let i = 0; i < 200_000; i++) {
    const deck = i % 3 === 1 ? twoSuits(rng) : i % 3 === 2 ? fiveRanks(rng) : FULL;
    const hand = shuffle(deck, rng).slice(0, 7);
    const mine = evaluate7(hand);
    if (mine !== evaluate(hand)) throw new Error(`mismatch on ${hand.join(" ")}: ${mine} vs ${evaluate(hand)}`);
    seen[mine >> 20]!++;
  }
  expect(seen.reduce((a, b) => a + b, 0)).toBe(200_000);
  // Coverage proven rather than assumed: no category is left to chance by the deal.
  expect(CATEGORIES.filter((_, c) => (seen[c] as number) < 200)).toEqual([]);
}, 60_000);
