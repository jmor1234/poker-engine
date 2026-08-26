import type { HandState } from "../types.ts";
import { type Profile, validateProfile } from "./profile.ts";

/**
 * Hands of tilt remaining, 0 for cold. State between hands, so it lives outside `decide` and outside
 * the profile: the caller keeps it and hands `decide` the profile the mood implies.
 */
export type Mood = number;

/** A loss this big, in big blinds, puts a bot on tilt. */
export const TILT_LOSS_BB = 25;
/** Hands of tilt at `tilt` 1. */
export const TILT_HANDS = 6;
/** How far looseness and aggression rise at `tilt` 1. Pace falls by half of it. */
export const TILT_SHIFT = 0.25;

/**
 * The next moods, one call over a completed hand. `profiles` and `moods` are in the same seat order
 * as `state.seats`; a seat with no profile (the hero) never tilts. A loss of TILT_LOSS_BB or more
 * starts the count over, so a second big loss restarts rather than stacks; anything else counts down.
 */
export function afterHand(profiles: readonly (Profile | undefined)[], moods: readonly Mood[], state: HandState): Mood[] {
  const started = state.events[0];
  if (started?.type !== "handStarted") throw new Error("afterHand needs a hand that started");
  return state.seats.map((seat, i) => {
    const profile = profiles[i];
    if (!profile) return 0;
    const loss = (started.setup.seats[i]?.stack ?? 0) - seat.stack;
    if (loss >= TILT_LOSS_BB * state.bigBlind) return Math.round(TILT_HANDS * profile.tilt);
    return Math.max(0, (moods[i] ?? 0) - 1);
  });
}

/** The profile `decide` is given. Cold it is the profile itself; hot it is looser, angrier, faster. */
export function inMood(profile: Profile, mood: Mood): Profile {
  if (!(mood > 0)) return profile;
  const shift = TILT_SHIFT * profile.tilt;
  return validateProfile({
    ...profile,
    looseness: clamp(profile.looseness + shift),
    aggression: clamp(profile.aggression + shift),
    pace: clamp(profile.pace - shift / 2),
  });
}

function clamp(x: number): number {
  return Math.min(1, Math.max(0, x));
}
