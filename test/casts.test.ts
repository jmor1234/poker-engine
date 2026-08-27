import { CAST, CASTS, type CastMember, castFor, memberOf } from "../src/bots/cast";
import { LADDER } from "../src/ladder";
import { PROFILE_KNOBS } from "../src/bots/profile";
import { GUEST, type SeatStats, simulate } from "./bots/simulate";

/**
 * The ladder's casts. Everything here is deterministic from the knobs, and the oracles (the bands, the Chen step
 * mapping) are transcribed from `docs/bots-design.md` by hand rather than imported, so a constant that moves in the
 * code has to be argued for in the doc before this file agrees with it.
 */

/** Rungs 2..8. Rung 1 is the shipped Kitchen cast and predates the curve. */
const RUNGS = ["backroom", "grind", "club", "society", "vault", "whale", "nosebleeds"] as const;

type Band = readonly [number, number];

/** `pace` is character, not skill, so it is the one knob the curve leaves free. */
const BANDED = ["looseness", "aggression", "bluff", "stickiness", "position", "tilt"] as const;

/** The curve table from docs/bots-design.md, transcribed. Bands are inclusive. */
const BANDS: Record<(typeof RUNGS)[number], Record<(typeof BANDED)[number], Band>> = {
  backroom: { looseness: [0.2, 0.85], aggression: [0.2, 0.8], bluff: [0, 0.25], stickiness: [0.3, 0.8], position: [0.1, 0.8], tilt: [0.2, 0.9] },
  grind: { looseness: [0.25, 0.75], aggression: [0.3, 0.8], bluff: [0.05, 0.25], stickiness: [0.3, 0.7], position: [0.3, 0.9], tilt: [0.1, 0.7] },
  club: { looseness: [0.3, 0.7], aggression: [0.4, 0.85], bluff: [0.05, 0.2], stickiness: [0.25, 0.6], position: [0.5, 0.95], tilt: [0.1, 0.6] },
  society: { looseness: [0.3, 0.65], aggression: [0.45, 0.9], bluff: [0.08, 0.2], stickiness: [0.2, 0.5], position: [0.6, 1], tilt: [0.05, 0.5] },
  vault: { looseness: [0.25, 0.6], aggression: [0.5, 0.9], bluff: [0.1, 0.2], stickiness: [0.2, 0.45], position: [0.7, 1], tilt: [0, 0.4] },
  whale: { looseness: [0.25, 0.55], aggression: [0.55, 0.9], bluff: [0.1, 0.22], stickiness: [0.15, 0.4], position: [0.8, 1], tilt: [0, 0.3] },
  nosebleeds: { looseness: [0.25, 0.5], aggression: [0.6, 0.95], bluff: [0.12, 0.22], stickiness: [0.1, 0.3], position: [0.9, 1], tilt: [0, 0.2] },
};

/**
 * The preflop opening step, transcribed from section C: the bar is quantized by Chen, and `20 * base` is
 * `7.9 - 5.6 * looseness`, so a profile opens the Chen point that value falls into. This is the doc's boundary list
 * (below 0.339 opens Chen 7, then 0.518, 0.696, 0.875) written as the arithmetic it came from.
 */
const chenStep = (looseness: number) => Math.ceil(7.9 - 5.6 * looseness);

const everyone: CastMember[] = Object.values(CASTS).flat();
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
const meanOf = (rung: (typeof RUNGS)[number], knob: "looseness" | "aggression" | "position" | "tilt") => mean(castFor(rung).map((m) => m[knob]));

test("the Chen mapping this file asserts against is the one the doc names", () => {
  expect([0.2, 0.4, 0.6, 0.8, 0.95].map(chenStep)).toEqual([7, 6, 5, 4, 3]);
});

test("every ladder table has a cast of five, and no bot sits in two rooms", () => {
  expect(Object.keys(CASTS).sort()).toEqual(LADDER.map((t) => t.id).sort());
  for (const table of LADDER) expect(castFor(table.id).length).toBe(5);
  expect(everyone.length).toBe(40);
  expect(new Set(everyone.map((m) => m.id)).size).toBe(40);
});

test("Kitchen's five are exactly the pinned list, and CAST is that cast", () => {
  expect(CAST).toBe(castFor("kitchen"));
  expect(CAST.map((m) => m.id)).toEqual(["bot-mel", "bot-doyle", "bot-rita", "bot-sam", "bot-yuki"]);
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

test("every knob of every member sits inside its rung's band", () => {
  for (const rung of RUNGS) {
    for (const m of castFor(rung)) {
      for (const knob of BANDED) {
        const [lo, hi] = BANDS[rung][knob];
        expect(m[knob], `${rung} ${m.name} ${knob}`).toBeGreaterThanOrEqual(lo);
        expect(m[knob], `${rung} ${m.name} ${knob}`).toBeLessThanOrEqual(hi);
      }
      for (const knob of PROFILE_KNOBS) expect(m[knob] >= 0 && m[knob] <= 1).toBe(true);
    }
  }
});

test("each room's two looseness outliers sit at the band's edges, at least 0.15 apart", () => {
  for (const rung of RUNGS) {
    const values = castFor(rung).map((m) => m.looseness);
    const [lo, hi] = BANDS[rung].looseness;
    expect([Math.min(...values), Math.max(...values)]).toEqual([lo, hi]);
    expect(hi - lo).toBeGreaterThanOrEqual(0.15);
  }
});

test("every cast spans at least two preflop opening steps, so a room is never one bot five times", () => {
  for (const table of LADDER) {
    const steps = new Set(castFor(table.id).map((m) => chenStep(m.looseness)));
    expect(steps.size).toBeGreaterThanOrEqual(2);
  }
});

test("up the ladder the rooms get tighter, more aggressive, more positional and steadier", () => {
  for (let i = 1; i < RUNGS.length; i++) {
    const prev = RUNGS[i - 1] as (typeof RUNGS)[number];
    const rung = RUNGS[i] as (typeof RUNGS)[number];
    expect(meanOf(rung, "looseness")).toBeLessThanOrEqual(meanOf(prev, "looseness"));
    expect(meanOf(rung, "aggression")).toBeGreaterThanOrEqual(meanOf(prev, "aggression"));
    expect(meanOf(rung, "position")).toBeGreaterThanOrEqual(meanOf(prev, "position"));
    expect(meanOf(rung, "tilt")).toBeLessThanOrEqual(meanOf(prev, "tilt"));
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
 * The one behavioural case here: the knobs are only worth banding if the rooms play differently. Two rungs far apart,
 * each dealt 500 hands at the same stakes through the harness behind `npm run bots:stats`, with GUEST in the sixth
 * seat so the table is full. Read the absolute numbers from the script; what is pinned is the gap.
 */
const HANDS = 500;
const SEED = 1;
const played = new Map<string, SeatStats[]>();

/** Run a room once, on the first test that asks for it, and keep the five members' rows. */
function statsFor(rung: string): SeatStats[] {
  let rows = played.get(rung);
  if (!rows) {
    rows = simulate([...castFor(rung), GUEST], HANDS, SEED).slice(0, 5);
    played.set(rung, rows);
  }
  return rows;
}

test("nobody in Back Room or Nosebleeds stacks off preflop, and Nosebleeds plays the tighter game", () => {
  for (const rung of ["backroom", "nosebleeds"]) {
    for (const s of statsFor(rung)) expect(s.preflopAllIn, `${rung} ${s.id}`).toBeLessThan(0.01);
  }
  const vpip = (rung: string) => mean(statsFor(rung).map((s) => s.vpip));
  expect(vpip("nosebleeds")).toBeLessThanOrEqual(vpip("backroom") - 0.08);
});
