import { CAST, CASTS, type CastMember, castFor, memberOf, seatedAt } from "../src/bots/cast";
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
  "bot-dax", "bot-esme", "bot-fenn", "bot-giles", "bot-ivo", "bot-jago", "bot-kestrel",
  "bot-cyrus", "bot-otis", "bot-saskia", "bot-vera",
  "bot-adair", "bot-roshan", "bot-yvette", "bot-colm", "bot-ines",
  "bot-briar", "bot-devon", "bot-elke", "bot-fitz", "bot-greer", "bot-kai", "bot-sable",
  "bot-harlow", "bot-jules", "bot-lior", "bot-margo", "bot-nadia", "bot-orrin", "bot-priya", "bot-teo",
];

/** Rooms whose pool is larger than five (Whale Waters sixteen, the Nosebleeds twenty), drawn five at a time; every other rung is fixed at five. */
const DRAWN_ROOMS = ["whale", "nosebleeds"] as const;
const FIXED_ROOMS = RUNGS.filter((r) => !(DRAWN_ROOMS as readonly string[]).includes(r));

/** The five original ids of each drawn room, as authored before the pool grew: the oracle for the room-average rule. */
const ORIGINAL_IDS: Record<(typeof DRAWN_ROOMS)[number], string[]> = {
  whale: ["bot-bram", "bot-nikita", "bot-hollis", "bot-zaid", "bot-lucia"],
  nosebleeds: ["bot-adair", "bot-roshan", "bot-yvette", "bot-colm", "bot-ines"],
};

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

test("every ladder table has its cast, and no bot sits in two rooms", () => {
  expect(Object.keys(CASTS).sort()).toEqual(LADDER.map((t) => t.id).sort());
  for (const rung of FIXED_ROOMS) expect(castFor(rung).length).toBe(5);
  expect(castFor("whale").length).toBe(16);
  expect(castFor("nosebleeds").length).toBe(20);
  expect(everyone.length).toBe(66);
  expect(new Set(everyone.map((m) => m.id)).size).toBe(66);
});

test("the sixty-six ids are exactly the pinned list, in room order, and CAST is Kitchen's five", () => {
  expect(RUNGS.flatMap((rung) => castFor(rung).map((m) => m.id))).toEqual(IDS);
  expect(CAST).toBe(castFor("kitchen"));
});

test("ids are bot- plus the lowercase name, and the names read as one word each", () => {
  for (const m of everyone) {
    expect(m.id).toBe(`bot-${m.name.toLowerCase()}`);
    expect(m.name).toMatch(/^[A-Z][a-z]+$/);
    expect(m.blurb.length).toBeGreaterThan(0);
  }
  expect(new Set(everyone.map((m) => m.name)).size).toBe(66);
});

test("no two in a room start with the same letter", () => {
  for (const table of LADDER) {
    const cast = castFor(table.id);
    const initials = cast.map((m) => m.name[0]);
    expect(new Set(initials).size).toBe(cast.length);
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
 * The whim knob's room means for the fixed rooms, authored in docs/bots-design.md's cast tables: falls up the
 * ladder as the rooms get steadier, never to zero. Written down here as the oracle a retune has to answer to,
 * the same way the ladder shape above is. The two drawn rooms answer to the room-average rule below instead.
 */
const WHIM_ROOM_MEAN: Record<Exclude<(typeof RUNGS)[number], (typeof DRAWN_ROOMS)[number]>, number> = {
  kitchen: 0.126,
  backroom: 0.118,
  grind: 0.122,
  club: 0.094,
  society: 0.094,
  vault: 0.084,
};

test("whim's room means match the authored table, within a small tolerance", () => {
  for (const rung of FIXED_ROOMS) {
    const values = castFor(rung).map((m) => m.whim);
    expect(Math.abs(mean(values) - (WHIM_ROOM_MEAN[rung as keyof typeof WHIM_ROOM_MEAN] as number)), rung).toBeLessThanOrEqual(0.02);
  }
});

test("nobody's whim is zero: every member clears the floor", () => {
  for (const m of everyone) expect(m.whim, m.name).toBeGreaterThanOrEqual(0.02);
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

/**
 * Whale Waters and the Nosebleeds grew from five to twelve, then (2026-10-02) to sixteen and twenty, so a
 * sitting draws variety without changing the room's strength: for every knob, the pool's mean stays close to
 * the five originals' mean, the oracle listed in `ORIGINAL_IDS`. Bluff is one knob where this cannot be
 * exact: both rooms already spend their one-bluffer-above-0.35 allowance on an original (Nikita, Roshan), so
 * every new member is capped at 0.35 and the pool's bluff mean can only approach the originals' mean from
 * below, and falls further from it with every member added. The bluff cap is the load-bearing rule (a room
 * built on raw-frequency bluffing is a room a calling station beats), so it wins the conflict, and bluff is
 * held instead to the ceiling the cap allows: the originals' bluff plus every other member at 0.35, within
 * the same 0.01. A new member authored under the cap (Cyrus, whose blurb says he rarely bluffs) spends that
 * 0.01; it does not grow with the pools. Whim is the other: the plan for it
 * (docs/bots-design.md section C) asks for a few high-whim characters in every room read that way from the
 * blurb, and Whale Waters' new seven (Dax, Esme, Fenn, Giles, Ivo, Jago, Kestrel) happen to carry more of
 * that than the five originals did, so the pool's whim mean sits above theirs. It gets the same looser
 * tolerance as bluff, for the same reason: the blurb wins the conflict.
 */
test("each drawn pool holds its room's average close to the five originals", () => {
  for (const rung of DRAWN_ROOMS) {
    const original = ORIGINAL_IDS[rung].map((id) => memberOf(id));
    const pool = castFor(rung);
    for (const knob of PROFILE_KNOBS) {
      const originalMean = mean(original.map((m) => m[knob]));
      const poolMean = mean(pool.map((m) => m[knob]));
      if (knob === "bluff") {
        const ceiling = (original.reduce((t, m) => t + m.bluff, 0) + 0.35 * (pool.length - original.length)) / pool.length;
        expect(Math.abs(poolMean - ceiling), `${rung} bluff`).toBeLessThanOrEqual(0.01);
        continue;
      }
      const tolerance = knob === "whim" ? 0.05 : 0.01;
      expect(Math.abs(poolMean - originalMean), `${rung} ${knob}`).toBeLessThanOrEqual(tolerance);
    }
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

test("seatedAt is deterministic for one session id, and a five-member room seats all five in order", () => {
  expect(seatedAt("whale", "session-1")).toEqual(seatedAt("whale", "session-1"));
  expect(seatedAt("kitchen", "session-1")).toEqual(castFor("kitchen"));
});

test("across many session ids, seatedAt draws five of a drawn room with no duplicate and covers the pool", () => {
  for (const rung of DRAWN_ROOMS) {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const drawn = seatedAt(rung, `session-${i}`);
      expect(drawn.length, rung).toBe(5);
      expect(new Set(drawn.map((m) => m.id)).size, rung).toBe(5);
      for (const m of drawn) seen.add(m.id);
    }
    expect(seen.size, rung).toBe(castFor(rung).length);
  }
});

/**
 * The behavioural cases: the knobs are only worth writing down if the rooms play differently at the table. Two of
 * `scripts/ladder-study.ts`'s heroes sit in seat 0 against three rooms for the same seeded hands. Only facts a single
 * 30000-hand seed can see are pinned, with slack around what this run measures (2026-09-04, the bar answering to pot
 * odds): the Nosebleeds pot is a real pot (12.01 big blinds here, 11.78 on the mean of seeds 1 to 6 with a lowest of
 * 11.68), no amount of calling beats the top room (the station hero -36.2 here, on a six-seed mean of -34.97 with a
 * 5.58 standard deviation and a highest of -28.71, which leaves the -20 band 8 BB/100 of slack), and nobody stacks off
 * preflop. These are wide bands on one seed, and the five a drawn room seats on that seed change whenever its pool
 * grows (the Nosebleeds' seed-1 five has been Sable, Priya, Adair, Orrin and Margo since 2026-10-02, measured then
 * at a 21.0 big blind pot and the station at -88.1), so the numbers above are the record of when the bands were
 * set; the room-average rule, not these pins, is what guards a pool change.
 * The solid hero's climb is not asserted: it is inside the noise of any one seed, so it lives in the
 * tables in `docs/bots-design.md` and in the deterministic shape above.
 */
const HANDS = 30_000;
const SEED = 1;
const HERO: Profile = { id: "hero", looseness: 0.4, aggression: 0.7, bluff: 0.1, stickiness: 0.2, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 };
/**
 * The station hero: Sam's knobs, as `ladder-study` borrows them. A player who calls everything down.
 * Attentiveness is not borrowed: every hero here is a fixed reference player who does not adapt, so the room is the
 * only thing that changes between runs.
 */
const station = (): Profile => {
  const { looseness, aggression, bluff, stickiness, pace, position, tilt } = memberOf("bot-sam");
  return { id: "hero", looseness, aggression, bluff, stickiness, pace, position, tilt, attentiveness: 0, whim: 0 };
};
const played = new Map<string, ReturnType<typeof simulateTable>>();

/** Run a hero against a room once, on the first test that asks for it, keyed so two heroes share the room's runs. */
function runOf(rung: string, hero: Profile = HERO, key = rung): ReturnType<typeof simulateTable> {
  let run = played.get(key);
  if (!run) {
    run = simulateTable([hero, ...seatedAt(rung, `seed-${SEED}`)], HANDS, SEED);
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

test("nobody stacks off preflop at 150 big blinds, in any of the three rooms", () => {
  for (const rung of ["kitchen", "society", "nosebleeds"]) {
    for (const s of runOf(rung).rows) expect(s.preflopAllIn, `${rung} ${s.id}`).toBeLessThan(0.01);
  }
}, SLOW);
