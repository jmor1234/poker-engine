import { decide } from "../../src/bots/decide";
import type { Profile } from "../../src/bots/profile";
import type { Reads } from "../../src/bots/reads";
import type { Rng } from "../../src/rng";
import { HERO_SEAT } from "../../src/table";
import type { Action, HandState } from "../../src/types";
import { playerView } from "../../src/view";

export type Step =
  | { kind: "done" }
  | { kind: "hero" }
  | { kind: "bot"; seat: number; action: Action; thinkMs: number };

/**
 * Who acts next, and for a bot what it does and how long it should appear to think. Pure, so the pacing is testable
 * without a screen: the caller owns the waiting and the `apply`. `profiles` is in seat order, seat 1 first.
 */
export function step(state: HandState, profiles: readonly Profile[], rng: Rng, reads: Reads = {}): Step {
  if (state.street === "complete") return { kind: "done" };
  const seat = state.toAct;
  if (seat === HERO_SEAT) return { kind: "hero" };
  const profile = profiles[seat - 1];
  if (!profile) throw new Error(`no profile for seat ${seat}`);
  const { action, thinkMs } = decide(profile, playerView(state, seat), rng, reads);
  return { kind: "bot", seat, action, thinkMs };
}
