import { boardTable, chen, COMBOS, MIN_WIDTH, NARROW, PERCENTILE, percentileOf, relative, reraiseWidth, widthOf } from "../../src/bots/range";
import { POPULATION_VPIP } from "../../src/bots/reads";
import { type Card, parseCards } from "../../src/cards";
import { evaluate } from "../../src/evaluate";

/**
 * The oracles here own nothing the code owns. Ranks are checked against the engine's `evaluate`, the
 * one that settles pots; relative strength at width 1 is checked against an enumeration written in
 * this file from that same evaluator, so nothing about the board table proves itself.
 */

const cards = (text: string) => parseCards(text);
const two = (text: string) => cards(text) as [Card, Card];
const rankOf = (hole: string, board: string) => evaluate([...cards(hole), ...cards(board)]);

/** Every combo, best first by the same key `range.ts` orders on, rebuilt here from `chen` alone. */
function ordered(): { a: Card; b: Card; key: number }[] {
  const all: { a: Card; b: Card; key: number }[] = [];
  for (let a = 0; a < 52; a++) {
    for (let b = a + 1; b < 52; b++) {
      const lo = Math.min(a >> 2, b >> 2) + 2;
      const tie = (((lo - 2) / 12) * 0.9 + ((a & 3) === (b & 3) ? 0.1 : 0)) / 100;
      all.push({ a, b, key: chen(a, b) + tie });
    }
  }
  return all.sort((x, y) => y.key - x.key);
}

/**
 * Relative strength at width 1, enumerated with the engine's evaluator over every combo the board and
 * the hole cards leave. Slow and obvious: the independent oracle for the fast path.
 */
function enumerated(hole: string, board: string): number {
  const h = cards(hole);
  const b = cards(board);
  const mine = evaluate([...h, ...b]);
  const dead = new Set([...h, ...b]);
  let counted = 0;
  let beaten = 0;
  for (let x = 0; x < 52; x++) {
    if (dead.has(x)) continue;
    for (let y = x + 1; y < 52; y++) {
      if (dead.has(y)) continue;
      const r = evaluate([x, y, ...b]);
      counted++;
      if (r < mine) beaten++;
      else if (r === mine) beaten += 0.5;
    }
  }
  return beaten / counted;
}

test("the preflop percentile runs from the aces to the worst hand there is", () => {
  const all = ordered();
  expect(all.length).toBe(COMBOS);

  // the six ace combos are one class, and it is the first: they are the whole top of the ordering
  expect(percentileOf(...two("Ah As"))).toBeCloseTo(6 / COMBOS, 12);
  expect(all.slice(0, 6).every((c) => (c.a >> 2) === 12 && (c.b >> 2) === 12)).toBe(true);

  // the worst hand is the end of the ordering, so its percentile is exactly 1
  expect(percentileOf(...two("7c 2d"))).toBe(1);
  const last = all[all.length - 1] as { a: Card; b: Card };
  expect(percentileOf(last.a, last.b)).toBe(1);

  // monotone along the ordering, and every combo inside (0, 1]
  let previous = 0;
  for (const c of all) {
    const p = percentileOf(c.a, c.b);
    expect(p).toBeGreaterThanOrEqual(previous);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThanOrEqual(1);
    previous = p;
  }
  expect(previous).toBe(1);
  // both index orders give the same number
  expect(PERCENTILE[0 * 52 + 4]).toBe(PERCENTILE[4 * 52 + 0]);
});

test("the ordering is 101 classes, and the narrowest width the model uses admits 36 combos", () => {
  const all = ordered().map((c) => percentileOf(c.a, c.b));
  // Chen's seventeen scores cut by the low card and suitedness. Not injective, and the doc says so:
  // 2-2 and A-2 offsuit are both Chen 5 with a deuce as the low card, so nothing separates them
  expect(new Set(all).size).toBe(101);
  expect(percentileOf(...two("2c 2d"))).toBe(percentileOf(...two("Ac 2d")));

  // the count `relative`'s throw is an invariant rather than a fallback because of: 36 combos survive
  // MIN_WIDTH, and a board plus two hole cards can take at most a handful of them
  expect(all.filter((p) => p <= MIN_WIDTH).length).toBe(36);
});

test("the ordering is the one the preflop grade already used", () => {
  const p = (hand: string) => percentileOf(...two(hand));
  // better hands sit lower, and suitedness and the low card break the ties Chen leaves
  expect(p("Ah As")).toBeLessThan(p("Kh Ks"));
  expect(p("Kh Ks")).toBeLessThan(p("Ah Kh"));
  expect(p("Ah Kh")).toBeLessThan(p("Ah Kd"));
  expect(p("Ah Kd")).toBeLessThan(p("7c 2d"));
  // and a class is shared: the four aces-king suited combos are one percentile
  expect(p("Ah Kh")).toBe(p("As Ks"));
});

test("a board table holds every combo the board leaves, ranked by the engine", () => {
  for (const board of ["Kd 8c 3h", "Kd 8c 3h Qs", "Kd 8c 3h Qs 2d"]) {
    const b = cards(board);
    const table = boardTable(b);
    expect(table.combos.length).toBe(((52 - b.length) * (51 - b.length)) / 2);
    expect(table.board).toEqual([...b].sort((x, y) => x - y));

    const seen = new Set<string>();
    for (const c of table.combos) {
      expect(b.includes(c.hi) || b.includes(c.lo)).toBe(false);
      expect(c.hi).toBeGreaterThan(c.lo);
      expect(c.rank).toBe(evaluate([c.hi, c.lo, ...b]));
      expect(c.percentile).toBe(percentileOf(c.hi, c.lo));
      seen.add(`${c.hi}:${c.lo}`);
    }
    expect(seen.size).toBe(table.combos.length);
  }
});

test("the memo is keyed on the board's cards, so a stale table cannot be served", () => {
  const flop = boardTable(cards("Kd 8c 3h"));
  expect(boardTable(cards("Kd 8c 3h"))).toBe(flop);
  // the same three cards in another order are the same board
  expect(boardTable(cards("3h Kd 8c"))).toBe(flop);

  const other = boardTable(cards("Kd 8c 2h"));
  expect(other).not.toBe(flop);
  expect(other.board).not.toEqual(flop.board);

  // and the evicted board rebuilds to the same content rather than coming back wrong
  const again = boardTable(cards("Kd 8c 3h"));
  expect(again).not.toBe(flop);
  expect(again).toEqual(flop);

  expect(() => boardTable(cards("Kd 8c"))).toThrow(/3\.\.5 cards/);
  expect(() => boardTable(cards("Kd 8c 3h Qs 2d 4c"))).toThrow(/3\.\.5 cards/);
});

test("relative strength at width 1 is exactly an enumeration against the engine's evaluator", () => {
  const spots = [
    ["Th 3c", "Ah Kh Qh Jh 2c"],
    ["7s 2d", "Ah Kd Qc Jh Ts"],
    ["8s 7d", "Kd 8c 3h"],
    ["Ac Ad", "9c 9d 9h 9s 2c"],
    ["Ac Ad", "5c 6d 7h 8s 9c"],
    ["Kh Qh", "Jh Th 2c"],
    ["6c 6d", "Kd 8c 3h Qs"],
  ] as const;
  for (const [hole, board] of spots) {
    const r = relative(rankOf(hole, board), boardTable(cards(board)), 1, cards(hole));
    expect(r, `${hole} on ${board}`).toBeCloseTo(enumerated(hole, board), 12);
  }
});

test("a hand that beats everything is 1, and one that beats nothing is near 0", () => {
  const royal = ["Th 3c", "Ah Kh Qh Jh 2c"] as const;
  for (const width of [MIN_WIDTH, 0.1, 0.5, 1]) {
    expect(relative(rankOf(...royal), boardTable(cards(royal[1])), width, cards(royal[0]))).toBe(1);
  }

  // seven-deuce on a broadway board plays the board's top cards and beats almost nothing; against the
  // top 3% it beats nothing at all, and the set it is measured over is still not empty
  const board = "Ah Kd Qc Jh 4s";
  const table = boardTable(cards(board));
  const air = (width: number) => relative(rankOf("7s 2d", board), table, width, cards("7s 2d"));
  expect(air(1)).toBeLessThan(0.15);
  expect(air(0.2)).toBeLessThan(0.02);
  expect(air(MIN_WIDTH)).toBe(0);
});

test("a narrower range holds more of the hands that beat a middle pair", () => {
  // 8-7 on K-8-3: middle pair, ahead of most random hands, and behind more of a range the tighter it
  // gets, because a tight range is overpairs and top pair where a random hand is mostly nothing
  const board = "Kd 8c 3h";
  const table = boardTable(cards(board));
  const middle = (width: number) => relative(rankOf("8s 7d", board), table, width, cards("8s 7d"));
  expect(middle(1)).toBeGreaterThan(0.7);
  expect(middle(1)).toBeLessThan(0.85);
  expect(middle(0.5)).toBeLessThan(middle(1));
  expect(middle(0.2)).toBeLessThan(middle(0.5));
  expect(middle(MIN_WIDTH)).toBeLessThan(middle(0.2));
});

test("the filtered range is never empty at MIN_WIDTH, whatever the board and the hand", () => {
  const boards = ["9c 9d 9h 9s 2c", "5c 6d 7h 8s 9c", "Ah Kd Qc Jh Ts", "Kd 8c 3h", "Kd 8c 3h Qs"];
  const holes = ["Ac Ad", "7s 2d"];
  for (const board of boards) {
    const table = boardTable(cards(board));
    for (const hole of holes) {
      for (const width of [MIN_WIDTH, 0.1, 0.5, 1]) {
        const r = relative(rankOf(hole, board), table, width, cards(hole));
        expect(Number.isFinite(r), `${hole} on ${board} at ${width}`).toBe(true);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(1);
      }
    }
  }

  // the throw is the invariant's alarm, not a fallback: only a width no model uses can empty the set
  const table = boardTable(cards("Kd 8c 3h"));
  expect(() => relative(rankOf("8s 7d", "Kd 8c 3h"), table, 0, cards("8s 7d"))).toThrow(/no combos/);
});

test("relative does not touch the table, which every seat shares", () => {
  const table = boardTable(cards("Kd 8c 3h Qs 2d"));
  const before = structuredClone({ board: table.board, combos: table.combos });
  const combos = table.combos;
  for (const width of [MIN_WIDTH, 0.3, 1]) {
    relative(rankOf("Ac Ad", "Kd 8c 3h Qs 2d"), table, width, cards("Ac Ad"));
    relative(rankOf("7s 4d", "Kd 8c 3h Qs 2d"), table, width, cards("7s 4d"));
  }
  expect({ board: table.board, combos: table.combos }).toEqual(before);
  expect(table.combos).toBe(combos);
});

test("a width narrows with every bet and widens with a loose read", () => {
  // a seat that has never bet, read as the population, represents everything it plays
  expect(widthOf(0, POPULATION_VPIP, 1)).toBe(1);
  expect(widthOf(1, POPULATION_VPIP, 1)).toBeCloseTo(NARROW, 12);
  expect(widthOf(2, POPULATION_VPIP, 1)).toBeCloseTo(NARROW * NARROW, 12);

  // attentiveness 0 is the read switched off, whatever the seat does
  for (const read of [0.05, POPULATION_VPIP, 0.9]) expect(widthOf(2, read, 0)).toBeCloseTo(NARROW * NARROW, 12);

  // a looser seat represents more, a tighter one less. At zero bets the loose side is already at the
  // clamp, since a seat that has not bet cannot represent more than everything
  expect(widthOf(0, 0.45, 1)).toBe(widthOf(0, POPULATION_VPIP, 1));
  for (const bets of [1, 2, 3]) {
    expect(widthOf(bets, 0.45, 1)).toBeGreaterThan(widthOf(bets, POPULATION_VPIP, 1));
    expect(widthOf(bets, POPULATION_VPIP, 1)).toBeGreaterThan(widthOf(bets, 0.05, 1));
    expect(widthOf(bets, 0.45, 1)).toBeGreaterThan(widthOf(bets, 0.45, 0.5));
  }

  // bounded at both ends: a maniac's fourth barrel never represents nothing, and no read exceeds 1
  expect(widthOf(20, POPULATION_VPIP, 1)).toBe(MIN_WIDTH);
  expect(widthOf(0, 0.95, 1)).toBe(1);
  expect(widthOf(1, 0.02, 1)).toBeGreaterThanOrEqual(MIN_WIDTH);
});

/** Hand-computed: the level's width times `1 + attentiveness * (read / 0.3 - 1)`. */
test("reraiseWidth is the raise level's range, a 5-bet and beyond alike, widened by the raiser's read", () => {
  expect(reraiseWidth(2, 0.3, 1)).toBeCloseTo(0.1, 12);
  expect(reraiseWidth(3, 0.3, 1)).toBeCloseTo(0.05, 12);
  expect(reraiseWidth(4, 0.3, 1)).toBeCloseTo(0.04, 12);
  expect(reraiseWidth(6, 0.3, 1)).toBeCloseTo(0.04, 12);
  expect(reraiseWidth(2, 0.6, 1)).toBeCloseTo(0.2, 12);
  expect(reraiseWidth(2, 0.6, 0.5)).toBeCloseTo(0.15, 12);
  expect(reraiseWidth(2, 0.6, 0)).toBeCloseTo(0.1, 12);
});
