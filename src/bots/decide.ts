import { rank, suit } from "../cards";
import { evaluate } from "../evaluate";
import type { Rng } from "../rng";
import type { Action, LegalActions, PlayerView } from "../types";
import type { Profile } from "./profile";

export interface Decision {
  action: Action;
  thinkMs: number;
}

/**
 * Baseline decision: a crude strength estimate against a looseness threshold, aggression deciding
 * whether to bet or raise. Deliberately simple; character tuning is a later pass. Always legal.
 */
export function decide(profile: Profile, view: PlayerView, rng: Rng): Decision {
  const strength = handStrength(view);
  const threshold = 0.55 - 0.45 * profile.looseness;
  const legal = view.legal;
  const marginal = Math.abs(strength - threshold) < 0.1;
  const thinkMs = 300 + rng.int(700) + (marginal ? rng.int(2500) : 0);

  if (strength < threshold) {
    return { action: legal.check ? { type: "check" } : { type: "fold" }, thinkMs };
  }
  if (rng.next() < profile.aggression) {
    if (legal.bet) return { action: { type: "bet", to: clamp(Math.round((view.pot * 2) / 3), legal.bet) }, thinkMs };
    if (legal.raise) return { action: { type: "raise", to: clamp(view.currentBet * 3, legal.raise) }, thinkMs };
  }
  if (legal.check) return { action: { type: "check" }, thinkMs };
  if (legal.call) return { action: { type: "call" }, thinkMs };
  return { action: { type: "fold" }, thinkMs };
}

/** Uniform over legal action types, biased toward min and max sizes to exercise side pots. Test driver. */
export function randomAction(legal: LegalActions, rng: Rng): Action {
  const options: Action[] = [];
  if (legal.fold) options.push({ type: "fold" });
  if (legal.check) options.push({ type: "check" });
  if (legal.call) options.push({ type: "call" });
  for (const [type, r] of [["bet", legal.bet], ["raise", legal.raise]] as const) {
    if (!r) continue;
    const to = [r.min, r.max, r.min + rng.int(r.max - r.min + 1)][rng.int(3)] as number;
    options.push({ type, to });
  }
  return options[rng.int(options.length)] as Action;
}

function clamp(to: number, r: { min: number; max: number }): number {
  return Math.max(r.min, Math.min(r.max, to));
}

/** Rough 0..1 strength. Preflop from hole card shape; postflop from made-hand category. */
function handStrength(view: PlayerView): number {
  const [a, b] = view.holeCards;
  if (view.board.length === 0) {
    const hi = Math.max(rank(a), rank(b)), lo = Math.min(rank(a), rank(b));
    if (hi === lo) return 0.6 + (hi / 14) * 0.4;
    let s = ((hi + lo) / 28) * 0.7;
    if (suit(a) === suit(b)) s += 0.06;
    if (hi - lo === 1) s += 0.06;
    return s;
  }
  const r = evaluate([a, b, ...view.board]);
  const cat = r >> 20;
  const top = (r >> 16) & 0xf;
  return Math.min(1, cat / 8 + (top / 14) * 0.12);
}
