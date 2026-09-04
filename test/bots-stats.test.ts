import { CAST } from "../src/bots/cast";
import { GUEST, type SeatStats, type TableStats, simulateTable } from "./bots/simulate";

/**
 * The harness behind `npm run bots:stats`, run at 1500 hands. The absolute numbers belong to tuning
 * and are read from the script; what is asserted here is a band wide enough to survive a retune and
 * narrow enough that a broken brain falls out of it.
 */
const HANDS = 1500;
const SEED = 1;

let cached: { seats: Map<string, SeatStats>; table: TableStats } | undefined;

/** Run once, on the first test that asks for it, and share the result. */
function run(): NonNullable<typeof cached> {
  if (!cached) {
    const { rows, table } = simulateTable([...CAST, GUEST], HANDS, SEED);
    cached = { seats: new Map(CAST.map((m, i) => [m.name, rows[i] as SeatStats])), table };
  }
  return cached;
}

function of(name: string): SeatStats {
  return run().seats.get(name) as SeatStats;
}

/** Percent of hands dealt that each regular plays voluntarily. */
const VPIP_BANDS: [string, number, number][] = [
  ["Mel", 0.03, 0.2],
  ["Doyle", 0.1, 0.3],
  ["Rita", 0.18, 0.38],
  ["Sam", 0.32, 0.6],
  ["Yuki", 0.42, 0.72],
];

test("each regular plays a range a person would recognise as theirs", () => {
  for (const [name, low, high] of VPIP_BANDS) {
    expect(of(name).vpip).toBeGreaterThanOrEqual(low);
    expect(of(name).vpip).toBeLessThanOrEqual(high);
    expect(of(name).pfr).toBeLessThanOrEqual(of(name).vpip);
  }
});

test("the cast plays in its own order: Mel tightest, Yuki loosest", () => {
  const vpip = CAST.map((m) => of(m.name).vpip);
  for (let i = 1; i < vpip.length; i++) expect(vpip[i] as number).toBeGreaterThan(vpip[i - 1] as number);
});

test("Doyle and Yuki raise the hands they play, Sam calls with his", () => {
  expect(of("Doyle").pfr / of("Doyle").vpip).toBeGreaterThanOrEqual(0.5);
  expect(of("Yuki").pfr / of("Yuki").vpip).toBeGreaterThanOrEqual(0.5);
  expect(of("Sam").pfr / of("Sam").vpip).toBeLessThanOrEqual(0.35);
});

test("nobody stacks off preflop at 150 big blinds", () => {
  for (const m of CAST) expect(of(m.name).preflopAllIn).toBeLessThan(0.01);
});

test("Sam goes to showdown more than anyone else at the table", () => {
  for (const m of CAST) if (m.name !== "Sam") expect(of("Sam").showdown).toBeGreaterThan(of(m.name).showdown);
});

/**
 * The one aggregate band draws brought, re-measured under relative strength. Betting and calling
 * draws puts money in, and so does a grade that keeps medium hands in a pot they are ahead in: the
 * mean pot read 22.1 BB before draws, 25.0 after, and 28.7 on the six seeds 1 to 6 under relative
 * strength (26.80 to 29.84, standard deviation 1.16, against 25.19 to 26.40 for the same six seeds
 * under the ladder). The band is four standard deviations either side, rounded out; it still
 * excludes the pre-draws brain on one side and a grade that ran away on the other, and a retune that
 * moves it is re-read, like the bands above.
 */
test("the pot is a real pot, and no grade runs away with it", () => {
  const pot = run().table.meanPot / run().table.bigBlind;
  expect(pot).toBeGreaterThan(24);
  expect(pot).toBeLessThan(34);
});

test("tilt is live at the table: Yuki plays hot hands, Mel almost never does", () => {
  expect(of("Yuki").tilted).toBeGreaterThan(0.1);
  expect(of("Mel").tilted).toBeLessThan(0.05);
});
