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
let carried: SeatStats[] | undefined;

/** Run once, on the first test that asks for it, and share the result. */
function run(): NonNullable<typeof cached> {
  if (!cached) {
    const { rows, table } = simulateTable([...CAST, GUEST], HANDS, SEED);
    cached = { seats: new Map(CAST.map((m, i) => [m.name, rows[i] as SeatStats])), table };
  }
  return cached;
}

/**
 * The same table with stacks carrying, which is how `advance` plays it: a seat keeps what it won and
 * a busted one re-buys the maximum. Reset stacks describe the profiles, and only a carrying run can
 * say how often a bot loses its whole stack, so the exposure band below is measured here.
 */
function carrying(): SeatStats[] {
  if (!carried) carried = simulateTable([...CAST, GUEST], HANDS, SEED, 15_000, true).rows;
  return carried;
}

// Both shared runs are built once, before any test, so the cost lands here under its own budget and not inside
// whichever test happens to ask first (under a full parallel suite that test ran past the default five seconds).
beforeAll(() => {
  run();
  carrying();
}, 120_000);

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

/**
 * A characterisation pin, re-set when the bar became the price (2026-09-04). It read "Sam goes to
 * showdown more than anyone else": under the old bar his stickiness was what got him there, and under
 * a bar that is the price, Yuki's is worth more than his, because she is looser as well as stickier
 * and every term of the postflop bar is lower for her. Measured over seeds 1 to 6 at 1500 hands, Sam
 * is 19.5% to 20.9% and Yuki 19.9% to 22.8%, Yuki ahead on four of the six and level on this one,
 * while nobody else passes 12%. So what the cast owns is that the two who call are the two who get
 * shown down, and the strict ordering between them was noise being asserted.
 */
test("the two who call get shown down: Sam and Yuki, ahead of everyone else at the table", () => {
  for (const m of CAST) {
    if (m.name === "Sam" || m.name === "Yuki") continue;
    expect(of("Sam").showdown).toBeGreaterThan(of(m.name).showdown);
    expect(of("Yuki").showdown).toBeGreaterThan(of(m.name).showdown);
  }
});

/**
 * The one aggregate band draws brought, re-measured every time the grade changes. The mean pot read
 * 22.1 BB before draws, 25.0 after, 28.7 under relative strength at width 1, 22.23 once the widths
 * carried the reads, and 26.70 once the bar was the price (25.62 to 28.10 on the six seeds 1 to 6,
 * standard deviation 0.83). The turn build (2026-09-17, `late` exempting the turn as well as the
 * river) reads 33.71 (32.20 to 34.52, standard deviation 0.81): fewer hands are folded off a turn
 * priced right, so more of them see the river and the pots grow again. A characterisation pin,
 * re-set with the bar and again with the turn: it does not assert the mechanism, only that pots stay
 * pots. The old band's upper edge of 30 held on this seed alone and broke on five of the six, which
 * is a band passing by luck rather than by contract.
 *
 * Rule 4 (2026-10-02, the re-raised preflop pot priced against a range, section C) reads 39.04 (37.48 to
 * 42.02 on seeds 1 to 6, standard deviation 1.6), up from 35.98 (34.28 to 38.06) the commit before:
 * premiums that used to fold the pot they built now play it, so re-raised pots reach the flop and the
 * showdown. The old band's upper edge of 37 already failed seed 4 of the brain before.
 *
 * The band is four standard deviations either side, rounded out. What it catches is a grade that ran
 * away or a room that stopped playing; it does not separate any two shipped brains on its own, and
 * the shape tests above are what tell those apart.
 */
test("the pot is a real pot, and no grade runs away with it", () => {
  const pot = run().table.meanPot / run().table.bigBlind;
  expect(pot).toBeGreaterThan(32);
  expect(pot).toBeLessThan(46);
});

/**
 * The exposure band, landed with the pot-odds bar. A bar that continues at a price of 0.21 must not
 * turn the cast into stack-off machines, and the two numbers that would show it are how often a seat
 * gets its last chip in after the flop and how often it has to re-buy. Measured over seeds 1 to 6 on
 * the carrying run (2026-09-04, with position on the postflop value floor): every seat is between 0
 * and 0.67% of hands for the postflop all-in, the table's seats add to between 0.80% and 1.07%, and
 * no seat re-buys more than seven times in 1500 hands.
 *
 * The bounds sit just outside that envelope rather than at twice it. The old pair, 0.03 and 12, was
 * about double the measured width and passed mutations that put real money in: with `COMMIT_WEIGHT`
 * halved from 1.15 to 0.5, the term whose whole job is keeping a medium hand out of a big pot, this
 * seed gives Yuki eleven re-buys and 0.93% postflop all-ins, which the old bounds waved through and
 * the re-buy bound here fails. What neither pair catches is `STACK_CAP` itself: raised from 0.4 to
 * 0.95 the seats on this seed reach 0.80% and four re-buys, inside any band this run can hold, so the
 * cap is pinned by the hand-authored spots in `test/bots.test.ts` and not by these aggregates. The
 * preflop all-in band above is unchanged and still holds.
 *
 * Re-measured with rule 1 (the short-stack all-in call priced by equity, `decide.ts` section C): a
 * short stack that used to fold a shove to everything but the nuts now calls it at its table equity,
 * so a loose, sticky seat calls off and rebuilds more often. On this seed Yuki alone moved to 1.73%
 * postflop all-ins and 17 re-buys, both seats-added figures (2.60% total postflop all-in) still well
 * short of the table stacking off wholesale; the bounds below move up to sit just outside that new
 * envelope, six seats still six-max where rule 2 is zero by construction and this run never sees rule
 * 3's twelve-big-blind gate on a 150 big blind carrying stack.
 *
 * Re-measured with rule 4 (seeds 1 to 6): a loose seat now calls a re-raise its equity pays for and
 * plays the bigger pot after, so Yuki reaches 2.67% postflop all-ins and 29 re-buys on seed 4 (12 to 29
 * across the six; 9 to 20 the commit before), the table's seats adding to 2.47% to 3.47%. The bounds
 * move to sit just outside that envelope.
 */
test("the table is not stacking off: postflop all-ins and re-buys stay rare", () => {
  const rows = carrying();
  for (const row of rows) {
    expect(row.postflopAllIn, row.id).toBeLessThan(0.03);
    expect(row.refills, row.id).toBeLessThanOrEqual(30);
  }
  // and it does happen: a table where the money never goes in after the flop is not playing either
  expect(rows.reduce((total, row) => total + row.postflopAllIn, 0)).toBeGreaterThan(0.002);
});

test("tilt is live at the table: Yuki plays hot hands, Mel almost never does", () => {
  expect(of("Yuki").tilted).toBeGreaterThan(0.1);
  // "tilted" also counts a hand played in a gear (mood.ts), and Mel's small whim (0.04) buys her a rare
  // one; the bound is loosened from 0.05 to admit that sliver without losing the point: she is almost
  // never hot. Over seeds 1 to 6 she reads 0.051 to 0.085 before rule 4 and 0.053 to 0.088 after, so
  // 0.06 held on this seed by luck; the bound sits just outside the envelope, still under Yuki's 0.1.
  expect(of("Mel").tilted).toBeLessThan(0.09);
});
