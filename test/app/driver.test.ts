import { step } from "../../app/table/driver";
import { CAST } from "../../src/bots/cast";
import { decide, randomAction } from "../../src/bots/decide";
import type { Profile } from "../../src/bots/profile";
import { emptyRead, type Reads } from "../../src/bots/reads";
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
      expect({ action: next.action, thinkMs: next.thinkMs }).toEqual({ action: expected.action, thinkMs: expected.thinkMs });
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
 * The reads reach the brain. Seat 1 on the river, heads up against seat 2 after seat 0 folded, facing
 * a 100 chip (the minimum) bet into a pot of 250 at 2300 chip stacks. The price is 100 / 450 = 0.2222
 * and the river bar, with no commitment term left to protect streets that are already over, is
 * 0.2222 * 0.75 + 0.075 = 0.2417. Seat 2 has made one bet, so with no read on it that bet represents
 * the top 60% of hands and queen-eight, unpaired on this king-high board, beats only 0.2373 of them, a
 * fold; read at 0.9 it represents everything, 0.6 * (0.9 / 0.3) clamped to 1, and the same queen-eight
 * beats 0.2470 of it, just enough to call. A `step` that dropped its fourth argument would fold in
 * both.
 */
test("step hands its reads to the brain", () => {
  const state = play(
    start([2_300, 2_300, 2_300], ["Ah Kh", "8c Qh", "Qc Jd"], "Kd 9s 4c 2h 3s", 2),
    "c", "f", "x", "x", "x", "x", "x", "x", "b100",
  );
  expect(state.toAct).toBe(1);
  expect(state.board.length).toBe(5);

  const profile: Profile = { id: "b", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 1, whim: 0 };
  const reads: Reads = { p2: { ...emptyRead(), dealt: 72, voluntary: 72 } };
  const acted = (r?: Reads) => {
    const next = step(state, [profile], seededRng(7), r);
    if (next.kind !== "bot") throw new Error(`expected a bot turn, got ${next.kind}`);
    return next.action;
  };

  expect(acted()).toEqual({ type: "fold" });
  expect(acted(reads)).toEqual({ type: "call" });
});
