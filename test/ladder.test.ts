import { buyInRange, LADDER } from "../src/ladder";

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
