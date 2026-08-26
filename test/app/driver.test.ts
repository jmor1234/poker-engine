import { BOTS } from "../../app/table/bots";
import { step } from "../../app/table/driver";
import { decide, randomAction } from "../../src/bots/decide";
import { buyInRange, LADDER } from "../../src/ladder";
import { actionCap, apply } from "../../src/reducer";
import { seededRng } from "../../src/rng";
import { finishHand, HERO_SEAT, join, startNextHand } from "../../src/table";
import type { HandState } from "../../src/types";
import { playerView } from "../../src/view";

/**
 * The fact the engine does not already prove: `step` reaches the end of a hand from every seat, naming the seat the
 * state says is to act. The oracle is a second rng advanced in lockstep, so a driver that dropped a profile, mixed up
 * a seat or invented a delay would disagree. `thinkMs` provenance is `decide`'s own test.
 */

const TABLE = LADDER[0] as (typeof LADDER)[number];

function sitting() {
  return join(TABLE, "11111111-1111-1111-1111-111111111111", "hero", BOTS.map((b) => b.id), buyInRange(TABLE).max, 10_000_000).session;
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
      const next = step(state, BOTS, bots);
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
      const expected = decide(BOTS[next.seat - 1]!, playerView(state, next.seat), oracle);
      expect({ action: next.action, thinkMs: next.thinkMs }).toEqual(expected);
      state = apply(state, next.action, next.thinkMs);
    }

    expect(state.street).toBe("complete");
    expect(step(state, BOTS, bots)).toEqual({ kind: "done" });
    session = finishHand(session, state).session;
  }

  expect(botTurns).toBeGreaterThan(100);
  expect(heroTurns).toBeGreaterThan(20);
});
