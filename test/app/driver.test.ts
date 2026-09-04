import { step } from "../../app/table/driver";
import { CAST } from "../../src/bots/cast";
import { decide, randomAction } from "../../src/bots/decide";
import type { Profile } from "../../src/bots/profile";
import type { Reads } from "../../src/bots/reads";
import { buyInRange, LADDER } from "../../src/ladder";
import { actionCap, apply } from "../../src/reducer";
import { seededRng } from "../../src/rng";
import { finishHand, HERO_SEAT, join, startNextHand } from "../../src/table";
import type { HandState } from "../../src/types";
import { playerView } from "../../src/view";
import { play, start } from "../helpers";

/**
 * The fact the engine does not already prove: `step` reaches the end of a hand from every seat, naming the seat the
 * state says is to act. The oracle is a second rng advanced in lockstep, so a driver that dropped a profile, mixed up
 * a seat or invented a delay would disagree. `thinkMs` provenance is `decide`'s own test.
 */

const TABLE = LADDER[0] as (typeof LADDER)[number];

function sitting() {
  return join(TABLE, "11111111-1111-1111-1111-111111111111", "hero", CAST.map((b) => b.id), buyInRange(TABLE).max, 10_000_000).session;
}

test("step drives every bot turn of a seeded hand to completion", () => {
  let session = sitting();
  let botTurns = 0;
  let heroTurns = 0;

  for (let seed = 1; seed <= 40; seed++) {
    const bots = seededRng(seed);
    const oracle = seededRng(seed);
    const hero = seededRng(seed * 7919);
    if (session.seats[HERO_SEAT]?.stack === 0) session = sitting();
    let state: HandState = startNextHand(session, seed);
    let guard = actionCap(state) + 2 * state.seats.length;

    for (;;) {
      const next = step(state, CAST, bots);
      if (next.kind === "done") break;
      expect(guard--).toBeGreaterThan(0);

      if (next.kind === "hero") {
        heroTurns++;
        expect(state.toAct).toBe(HERO_SEAT);
        state = apply(state, randomAction(playerView(state, HERO_SEAT).legal, hero));
        continue;
      }

      botTurns++;
      expect(next.seat).toBe(state.toAct);
      const expected = decide(CAST[next.seat - 1]!, playerView(state, next.seat), oracle);
      expect({ action: next.action, thinkMs: next.thinkMs }).toEqual(expected);
      state = apply(state, next.action, next.thinkMs);
    }

    expect(state.street).toBe("complete");
    expect(step(state, CAST, bots)).toEqual({ kind: "done" });
    session = finishHand(session, state).session;
  }

  expect(botTurns).toBeGreaterThan(100);
  expect(heroTurns).toBeGreaterThan(20);
});

/**
 * The reads reach the brain. Seat 1 faces a raise to 300 from seat 0 at 2300 chip stacks, where the
 * bar is 0.418492 and its K-J offsuit grades 0.350338: a fold. Reading the raiser at 0.9 against a
 * table mean of 0.5 takes 0.12 off the bar, and the same seat calls. A `step` that dropped its fourth
 * argument would fold in both.
 */
test("step hands its reads to the brain", () => {
  const state = play(start([2_300, 2_300, 2_300], ["Ah Ad", "Kh Jd", "7s 2c"], "", 0), "r300");
  expect(state.toAct).toBe(1);

  const profile: Profile = { id: "b", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 1 };
  const flat = { acted: 0, aggressive: 0 };
  const reads: Reads = { p0: { dealt: 72, voluntary: 72, ...flat }, p1: { dealt: 20, voluntary: 14, ...flat }, p2: { dealt: 60, voluntary: 0, ...flat } };
  const acted = (r?: Reads) => {
    const next = step(state, [profile], seededRng(7), r);
    if (next.kind !== "bot") throw new Error(`expected a bot turn, got ${next.kind}`);
    return next.action;
  };

  expect(acted()).toEqual({ type: "fold" });
  expect(acted(reads)).toEqual({ type: "call" });
});
