import { CAST, CASTS, type CastMember, castFor, memberOf } from "../src/bots/cast";
import { LADDER } from "../src/ladder";
import { PROFILE_KNOBS } from "../src/bots/profile";
import { simulateTable } from "./bots/simulate";
import type { Profile } from "../src/bots/profile";

/**
 * The ladder's casts. The knob values themselves are tuning, read from `scripts/ladder-study.ts` and written down in
 * `docs/bots-design.md`; restating them here as bands only made this file a second copy of the table, so it does not.
 * What is asserted is what a retune must not break: identity, the shape across rungs, and that the rooms still play
 * far enough apart to be different rooms.
 */

/** Every rung, bottom to top. The shape assertions run across this order. */
const RUNGS = ["kitchen", "backroom", "grind", "club", "society", "vault", "whale", "nosebleeds"] as const;

/** Bot ids are persisted identity: they sit in every saved hand record. Pinned literally, in room order. */
const IDS = [
  "bot-mel", "bot-doyle", "bot-rita", "bot-sam", "bot-yuki",
  "bot-bruno", "bot-faye", "bot-otto", "bot-cleo", "bot-hank",
  "bot-vance", "bot-tess", "bot-junie", "bot-pike", "bot-aldo",
  "bot-delia", "bot-rourke", "bot-kit", "bot-nils", "bot-beatrix",
  "bot-ingrid", "bot-casper", "bot-odile", "bot-marek", "bot-thane",
  "bot-solveig", "bot-emil", "bot-petra", "bot-auguste", "bot-wren",
  "bot-bram", "bot-nikita", "bot-hollis", "bot-zaid", "bot-lucia",
  "bot-adair", "bot-roshan", "bot-yvette", "bot-colm", "bot-ines",
];

/**
 * The preflop opening step, transcribed from section C: the bar is quantized by Chen, and `20 * base` is
 * `7.9 - 5.6 * looseness`, so a profile opens the Chen point that value falls into. This is the doc's boundary list
 * (below 0.339 opens Chen 7, then 0.518, 0.696, 0.875) written as the arithmetic it came from.
 */
const chenStep = (looseness: number) => Math.ceil(7.9 - 5.6 * looseness);

const everyone: CastMember[] = Object.values(CASTS).flat();
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
const meanOf = (rung: (typeof RUNGS)[number], knob: "aggression" | "attentiveness" | "position" | "stickiness" | "tilt") =>
  mean(castFor(rung).map((m) => m[knob]));

test("the Chen mapping this file asserts against is the one the doc names", () => {
  expect([0.2, 0.4, 0.6, 0.8, 0.95].map(chenStep)).toEqual([7, 6, 5, 4, 3]);
});

test("every ladder table has a cast of five, and no bot sits in two rooms", () => {
  expect(Object.keys(CASTS).sort()).toEqual(LADDER.map((t) => t.id).sort());
  for (const table of LADDER) expect(castFor(table.id).length).toBe(5);
  expect(everyone.length).toBe(40);
  expect(new Set(everyone.map((m) => m.id)).size).toBe(40);
});

test("the forty ids are exactly the pinned list, in room order, and CAST is Kitchen's five", () => {
  expect(RUNGS.flatMap((rung) => castFor(rung).map((m) => m.id))).toEqual(IDS);
  expect(CAST).toBe(castFor("kitchen"));
});

test("ids are bot- plus the lowercase name, and the names read as one word each", () => {
  for (const m of everyone) {
    expect(m.id).toBe(`bot-${m.name.toLowerCase()}`);
    expect(m.name).toMatch(/^[A-Z][a-z]+$/);
    expect(m.blurb.length).toBeGreaterThan(0);
  }
  expect(new Set(everyone.map((m) => m.name)).size).toBe(40);
});

test("no two in a room start with the same letter", () => {
  for (const table of LADDER) {
    const initials = castFor(table.id).map((m) => m.name[0]);
    expect(new Set(initials).size).toBe(5);
  }
});

test("every knob of every member is a number inside [0, 1]", () => {
  for (const m of everyone) for (const knob of PROFILE_KNOBS) expect(m[knob] >= 0 && m[knob] <= 1).toBe(true);
});

test("every room has a read to form: a looseness spread of 0.15 and two preflop opening steps", () => {
  for (const rung of RUNGS) {
    const values = castFor(rung).map((m) => m.looseness);
    expect(Math.round((Math.max(...values) - Math.min(...values)) * 100), rung).toBeGreaterThanOrEqual(15);
    expect(new Set(values.map(chenStep)).size, rung).toBeGreaterThanOrEqual(2);
  }
});

/**
 * The bluff cap, from the ladder section of the doc. The brain's bluff is a raw frequency whatever the board, so a
 * room built on it is a room a calling station beats. One designated bluffer per room may go to 0.5; everyone else
 * stays at 0.35 or under.
 */
test("bluff is capped: nobody above 0.5, and at most one member of a room above 0.35", () => {
  for (const m of everyone) expect(m.bluff, m.name).toBeLessThanOrEqual(0.5);
  for (const rung of RUNGS) {
    expect(castFor(rung).filter((m) => m.bluff > 0.35).length, rung).toBeLessThanOrEqual(1);
  }
});

test("up the ladder the rooms get more aggressive, more positional, more attentive, less sticky and steadier", () => {
  for (let i = 1; i < RUNGS.length; i++) {
    const prev = RUNGS[i - 1] as (typeof RUNGS)[number];
    const rung = RUNGS[i] as (typeof RUNGS)[number];
    expect(meanOf(rung, "aggression"), rung).toBeGreaterThanOrEqual(meanOf(prev, "aggression"));
    expect(meanOf(rung, "position"), rung).toBeGreaterThanOrEqual(meanOf(prev, "position"));
    expect(meanOf(rung, "attentiveness"), rung).toBeGreaterThanOrEqual(meanOf(prev, "attentiveness"));
    expect(meanOf(rung, "stickiness"), rung).toBeLessThanOrEqual(meanOf(prev, "stickiness"));
    expect(meanOf(rung, "tilt"), rung).toBeLessThanOrEqual(meanOf(prev, "tilt"));
  }
});

test("castFor throws on an unknown table and on an inherited property name", () => {
  expect(() => castFor("nosuch")).toThrow(/no cast for table nosuch/);
  expect(() => castFor("constructor")).toThrow(/no cast for table constructor/);
});

test("memberOf finds a member of any cast by id, and throws on an unknown one", () => {
  expect(memberOf("bot-mel")).toBe(castFor("kitchen")[0]);
  expect(memberOf("bot-ines")).toBe(castFor("nosebleeds")[4]);
  expect(() => memberOf("bot-nobody")).toThrow(/no cast member bot-nobody/);
  expect(() => memberOf("constructor")).toThrow(/no cast member constructor/);
});

/**
 * The behavioural cases: the knobs are only worth writing down if the rooms play differently at the table. Two of
 * `scripts/ladder-study.ts`'s heroes sit in seat 0 against three rooms for the same seeded hands. Only facts a single
 * 30000-hand seed can see are pinned, with slack around what this run measures: the Nosebleeds pot is a real pot
 * (13.91 big blinds here, 13.87 on the mean of seeds 1 to 6 with a 0.04 standard deviation), no amount of calling beats
 * the top room (the station hero -60.3 here, on a six-seed mean of -52.1 with a 6.8 standard deviation and a highest of
 * -45.1, which leaves the -20 band 25 BB/100 of slack), and nobody stacks off
 * preflop.
 * The solid hero's climb is not asserted: it is 11.7 BB/100
 * between the Kitchen and the Nosebleeds on the six-seed mean and inside the noise of any one seed, so it lives in the
 * tables in `docs/bots-design.md` and in the deterministic shape above.
 */
const HANDS = 30_000;
const SEED = 1;
const HERO: Profile = { id: "hero", looseness: 0.4, aggression: 0.7, bluff: 0.1, stickiness: 0.2, pace: 0, position: 1, tilt: 0, attentiveness: 0 };
/**
 * The station hero: Sam's knobs, as `ladder-study` borrows them. A player who calls everything down.
 * Attentiveness is not borrowed: every hero here is a fixed reference player who does not adapt, so the room is the
 * only thing that changes between runs.
 */
const station = (): Profile => {
  const { looseness, aggression, bluff, stickiness, pace, position, tilt } = memberOf("bot-sam");
  return { id: "hero", looseness, aggression, bluff, stickiness, pace, position, tilt, attentiveness: 0 };
};
const played = new Map<string, ReturnType<typeof simulateTable>>();

/** Run a hero against a room once, on the first test that asks for it. `cast` is the room unless a case replaces it. */
function runOf(rung: string, hero: Profile = HERO, key = rung, cast: readonly Profile[] = castFor(rung)): ReturnType<typeof simulateTable> {
  let run = played.get(key);
  if (!run) {
    run = simulateTable([hero, ...cast], HANDS, SEED);
    played.set(key, run);
  }
  return run;
}

const bb100 = (run: ReturnType<typeof simulateTable>) =>
  ((run.rows[0] as (typeof run.rows)[number]).net / run.table.bigBlind) * 100;

/** Six 30000-hand runs, so these carry their own timeout. */
const SLOW = 300_000;

test("the top room is alive: the Nosebleeds pot is still a real pot", () => {
  expect(runOf("nosebleeds").table.meanPot / runOf("nosebleeds").table.bigBlind).toBeGreaterThanOrEqual(10);
}, SLOW);

test("calling does not beat the top room: the station hero loses at the Nosebleeds", () => {
  expect(bb100(runOf("nosebleeds", station(), "nosebleeds-station"))).toBeLessThanOrEqual(-20);
}, SLOW);

/**
 * A maniac plays every hand and never adapts, so a room that notices gets to widen its call-downs against him. The
 * case is the same Nosebleeds cast twice, once as authored and once with every attentiveness forced to 0, and what is
 * asserted is the gap between the two. On six 30000-hand seeds (2026-09-04, under relative strength) the gap is
 * 73.8 BB/100 with a standard deviation of 4.7 across seeds and a minimum of 67.6
 * (74.8 on this one), so 50 sits 17.6 BB/100 under the lowest of them. That the maniac loses either way is not the
 * point: the
 * point is that the reads are what make it a beating. The aggression reading is what widened it from 48.2: a player
 * who bets every hand he plays is now read as one as well as as a player who plays every hand. The pressure reading
 * left it where it was, which is what a term that only moves the bluff should do to a player nobody needs to bluff,
 * and the measured priors tightened the spread across seeds without moving the mean. Relative strength left the gap
 * where it was and lifted its floor: 73.8 on the six seeds against 72.1, with the lowest seed up from 62.7 to 67.6.
 *
 * This case fails under the read widths and is left failing on purpose. Re-measured over the same six seeds
 * (2026-09-04) the gap is 6.34 BB/100, standard deviation 3.99, lowest 3.35, and the room's whole line against the
 * maniac went from -88.5 to -14.3. The cause is in "What the studies taught" and it is not a weight: a width cannot
 * represent a range wider than every hand, which is what a maniac has, so the read has nothing left to say about
 * him, where the bar shift it replaced went on lowering the bar. The band is not moved to fit that. Either the
 * widths learn to read a player who bets everything, which is what the unused aggression reading is for, or this
 * case is retired with a written reason; both are decisions for the increment that answers it. The parent
 * ruled (2026-09-04): the case is skipped, not deleted, until the bar answers to pot odds. With a probability
 * grade the number to compare against is the price, and the current bar demands about 45% to continue even
 * against a known any-two bettor, which is why a maniac now loses only 14 BB/100 at the Nosebleeds; the bar
 * shift this case was built on had been compensating by force. When the bar is pot odds plus the personality,
 * this case returns with a re-measured band.
 */
const MANIAC: Profile = { id: "hero", looseness: 1, aggression: 1, bluff: 0.5, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0 };
const unread = (rung: string): readonly Profile[] => castFor(rung).map((m) => ({ ...m, attentiveness: 0 }));

test.skip("the Nosebleeds take more off a maniac because they are paying attention", () => {
  const authored = bb100(runOf("nosebleeds", MANIAC, "nosebleeds-maniac"));
  const inattentive = bb100(runOf("nosebleeds", MANIAC, "nosebleeds-maniac-flat", unread("nosebleeds")));
  expect(inattentive - authored).toBeGreaterThanOrEqual(50);
}, SLOW);

test("nobody stacks off preflop at 150 big blinds, in any of the three rooms", () => {
  for (const rung of ["kitchen", "society", "nosebleeds"]) {
    for (const s of runOf(rung).rows) expect(s.preflopAllIn, `${rung} ${s.id}`).toBeLessThan(0.01);
  }
}, SLOW);
