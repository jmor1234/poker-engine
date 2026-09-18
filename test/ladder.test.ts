import { blindsAt, buyInRange, LADDER, LEVELS, tableById, TOURNAMENTS } from "../src/ladder";

// Transcribed by hand from overview.md section 4, dollars to cents.
const SPEC: [string, number, number, number, number][] = [
  ["The Kitchen Table", 50, 100, 6_000, 15_000],
  ["Back Room", 100, 200, 12_000, 30_000],
  ["The Grind", 200, 500, 30_000, 75_000],
  ["Club Level", 500, 1_000, 60_000, 150_000],
  ["High Society", 1_000, 2_500, 150_000, 375_000],
  ["The Vault", 2_500, 5_000, 300_000, 750_000],
  ["Whale Waters", 5_000, 10_000, 600_000, 1_500_000],
  ["Nosebleeds", 10_000, 25_000, 1_500_000, 3_750_000],
];

test("the ladder matches the spec table row for row", () => {
  expect(LADDER.map((t) => [t.name, t.smallBlind, t.bigBlind, buyInRange(t).min, buyInRange(t).max])).toEqual(SPEC);
});

test("table ids are distinct", () => {
  expect(new Set(LADDER.map((t) => t.id)).size).toBe(8);
});

// Transcribed by hand from docs/tournament-design.md's table, dollars to cents.
const SNG_SPEC: [string, string, number, number, number][] = [
  ["sng-grind", "Sit & Go, the Grind", 60_000, 300, 600],
  ["sng-vault", "Sit & Go, the Vault", 300_000, 1_500, 3_000],
  ["sng-nosebleeds", "Sit & Go, the Nosebleeds", 1_500_000, 7_500, 15_000],
];

test("the tournaments match the design table row for row, and the buy-in is the fixed range", () => {
  expect(TOURNAMENTS.map((t) => [t.id, t.name, t.sng?.buyIn, t.smallBlind, t.bigBlind])).toEqual(SNG_SPEC);
  for (const t of TOURNAMENTS) expect(buyInRange(t)).toEqual({ min: t.sng!.buyIn, max: t.sng!.buyIn });
});

test("tableById finds a cash table and a tournament, and throws on an unknown id", () => {
  expect(tableById("kitchen")).toBe(LADDER[0]);
  expect(tableById("sng-grind")).toBe(TOURNAMENTS[0]);
  expect(() => tableById("penthouse")).toThrow(/no table/);
});

test("blindsAt: a cash table returns its own blinds whatever the hand count", () => {
  expect(blindsAt(LADDER[0]!, 0)).toEqual({ smallBlind: 50, bigBlind: 100 });
  expect(blindsAt(LADDER[0]!, 999)).toEqual({ smallBlind: 50, bigBlind: 100 });
});

test("blindsAt: a tournament rises by level, hand 9 still level one, hand 10 level two, doubling every level past the list", () => {
  const grind = TOURNAMENTS[0]!;
  expect(blindsAt(grind, 0)).toEqual({ smallBlind: 300, bigBlind: 600 });
  expect(blindsAt(grind, 9)).toEqual({ smallBlind: 300, bigBlind: 600 });
  expect(blindsAt(grind, 10)).toEqual({ smallBlind: 450, bigBlind: 900 });
  expect(blindsAt(grind, 19)).toEqual({ smallBlind: 450, bigBlind: 900 });
  expect(blindsAt(grind, 20)).toEqual({ smallBlind: 600, bigBlind: 1_200 });
  const lastLevel = LEVELS.length - 1;
  expect(blindsAt(grind, lastLevel * 10)).toEqual({ smallBlind: (600 * LEVELS[lastLevel]!) / 2, bigBlind: 600 * LEVELS[lastLevel]! });
  // past the list the big blind doubles every level: 32x at the last listed level, 64x one past it, 1024x five past
  expect(blindsAt(grind, (lastLevel + 1) * 10)).toEqual({ smallBlind: 600 * 32, bigBlind: 600 * 64 });
  expect(blindsAt(grind, (lastLevel + 5) * 10)).toEqual({ smallBlind: 600 * 512, bigBlind: 600 * 1024 });
});

test("every level's blinds are whole cents for all three buy-ins", () => {
  for (const t of TOURNAMENTS) {
    for (let level = 0; level < LEVELS.length; level++) {
      const { smallBlind, bigBlind } = blindsAt(t, level * t.sng!.handsPerLevel);
      expect(Number.isInteger(smallBlind)).toBe(true);
      expect(Number.isInteger(bigBlind)).toBe(true);
    }
  }
});
