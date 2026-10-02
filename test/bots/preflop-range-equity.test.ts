import { type Card, parseCards } from "../../src/cards.ts";
import { evaluate } from "../../src/evaluate.ts";
import { PREFLOP_RANGE_EQUITY, RANGE_WIDTHS, rangeEquity } from "../../src/bots/preflop-range-equity.ts";
import { percentileOf } from "../../src/bots/range.ts";
import { seededRng, shuffle } from "../../src/rng.ts";

/**
 * The oracle is built differently from the generator: the reference evaluator (`evaluate`, not
 * `evaluateFast`), an opponent combo drawn at random from the range rather than enumerated, and a
 * board dealt off a shuffled deck rather than rejection-sampled, from its own seed.
 */
function monteCarlo(hero: Card[], width: number, trials: number): number {
  const rng = seededRng(7_002);
  const range: [Card, Card][] = [];
  for (let a = 0; a < 52; a++) {
    for (let b = a + 1; b < 52; b++) {
      if (hero.includes(a) || hero.includes(b)) continue;
      if (percentileOf(a, b) <= width) range.push([a, b]);
    }
  }
  let sum = 0;
  for (let t = 0; t < trials; t++) {
    const opp = range[rng.int(range.length)] as [Card, Card];
    const deck = shuffle(
      Array.from({ length: 52 }, (_, c) => c).filter((c) => !hero.includes(c) && !opp.includes(c)),
      rng,
    );
    const board = deck.slice(0, 5);
    const mine = evaluate([...hero, ...board]);
    const theirs = evaluate([...opp, ...board]);
    sum += mine > theirs ? 1 : mine === theirs ? 0.5 : 0;
  }
  return sum / trials;
}

// One cell per shape: a premium against the narrowest range, a pair against a 4-bet range, a big ace
// and a suited connector against a 3-bet range, junk against the widest, a small pair and an offsuit
// broadway in the narrow columns where the ordering is coarse, and one width between grid points.
const CELLS: [string, number][] = [
  ["Ah Ad", 0.03],
  ["Kh Kd", 0.05],
  ["Ah Kd", 0.1],
  ["8h 7h", 0.1],
  ["7h 2d", 0.4],
  ["9h 9d", 0.04],
  ["Kh Qd", 0.05],
  ["Th Td", 0.075],
];

test.each(CELLS)("%s against the top %s agrees with an independent Monte Carlo within 0.02", (hole, width) => {
  const hero = parseCards(hole);
  const oracle = monteCarlo(hero, width, 20_000);
  const table = rangeEquity(hero[0] as Card, hero[1] as Card, width);
  expect(Math.abs(table - oracle)).toBeLessThan(0.02);
});

test("a width past either end of the grid reads the end's column", () => {
  const [a, b] = parseCards("7h 2d") as [Card, Card];
  const row = PREFLOP_RANGE_EQUITY["72o"] as readonly number[];
  expect(rangeEquity(a, b, 0.9)).toBe(row[RANGE_WIDTHS.length - 1]);
  expect(rangeEquity(a, b, 0.001)).toBe(row[0]);
});

test("between grid widths the value is the linear blend of its two neighbours", () => {
  const [a, b] = parseCards("Kh Kd") as [Card, Card];
  const row = PREFLOP_RANGE_EQUITY.KK as readonly number[];
  const i = RANGE_WIDTHS.indexOf(0.05);
  const mid = ((RANGE_WIDTHS[i] as number) + (RANGE_WIDTHS[i + 1] as number)) / 2;
  expect(rangeEquity(a, b, mid)).toBeCloseTo(((row[i] as number) + (row[i + 1] as number)) / 2, 10);
});

test("has all 169 classes, one value per width", () => {
  expect(Object.keys(PREFLOP_RANGE_EQUITY)).toHaveLength(169);
  for (const [key, row] of Object.entries(PREFLOP_RANGE_EQUITY)) expect(row, key).toHaveLength(RANGE_WIDTHS.length);
});
