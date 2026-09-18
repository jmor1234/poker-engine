import type { Rng } from "../rng.ts";
import type { HandState } from "../types.ts";
import { type Profile, validateProfile } from "./profile.ts";

/**
 * State between hands, so it lives outside `decide` and outside the profile: the caller keeps it and
 * hands `decide` the profile the mood implies. `tilt` is the hands of tilt remaining, 0 for none.
 * `gear` is the hands of a gear change remaining, its sign the direction: positive loose, negative
 * tight, zero none. Both count down every hand, whichever is applied by `inMood`: tilt wins while it
 * runs, and a gear keeps counting down underneath it.
 */
export interface Mood {
  tilt: number;
  gear: number;
}

/** No tilt, no gear. What a seat with no profile always reads, and where every sitting starts. */
export const COLD: Mood = { tilt: 0, gear: 0 };

/** A loss this big, in big blinds, puts a bot on tilt. */
export const TILT_LOSS_BB = 25;
/** Hands of tilt at `tilt` 1, and hands a gear change lasts. */
export const TILT_HANDS = 6;
/** How far looseness and aggression rise at `tilt` 1. Pace falls by half of it. */
export const TILT_SHIFT = 0.25;
/** How far looseness and aggression move in a gear, independent of the tilt knob: a character who
 * never tilts still changes gear. Pace moves half of it, the other way. */
export const GEAR_SHIFT = 0.2;
/** How often a cold hand (no tilt, no gear) starts a gear, per unit of `whim`. A whim 0.2 character
 * starts a gear about once in 33 hands; a whim 0.03 character about once in 220. */
export const GEAR = 0.15;

/**
 * The next moods, one call over a completed hand. `profiles` and `moods` are in the same seat order
 * as `state.seats`; a seat with no profile (the hero) never tilts or gears. A loss of TILT_LOSS_BB or
 * more starts the tilt count over, so a second big loss restarts rather than stacks; anything else
 * counts both timers down. A seat that ends the hand with neither running may start a gear, direction
 * drawn at random, length `TILT_HANDS`, at `whim * GEAR` per hand: `rng` is what draws it, so the
 * caller's own stream decides it (`Table.tsx`'s `rngRef`, the harness's brain rng).
 */
export function afterHand(profiles: readonly (Profile | undefined)[], moods: readonly Mood[], state: HandState, rng: Rng): Mood[] {
  const started = state.events[0];
  if (started?.type !== "handStarted") throw new Error("afterHand needs a hand that started");
  return state.seats.map((seat, i) => {
    const profile = profiles[i];
    if (!profile) return COLD;
    const mood = moods[i] ?? COLD;
    const loss = (started.setup.seats[i]?.stack ?? 0) - seat.stack;
    const tilt = loss >= TILT_LOSS_BB * state.bigBlind ? Math.round(TILT_HANDS * profile.tilt) : Math.max(0, mood.tilt - 1);
    const gear = Math.max(0, Math.abs(mood.gear) - 1) * Math.sign(mood.gear);
    if (tilt === 0 && gear === 0 && rng.next() < profile.whim * GEAR) {
      return { tilt: 0, gear: (rng.next() < 0.5 ? 1 : -1) * TILT_HANDS };
    }
    return { tilt, gear };
  });
}

/**
 * The profile `decide` is given. Cold it is the profile itself. On tilt it is looser, angrier and
 * faster, exactly as before; tilt wins while it runs. Otherwise, in a gear, the same three knobs move
 * by `GEAR_SHIFT` instead, loose up and tight down, independent of the tilt knob.
 */
export function inMood(profile: Profile, mood: Mood): Profile {
  if (mood.tilt > 0) return shifted(profile, TILT_SHIFT * profile.tilt);
  if (mood.gear !== 0) return shifted(profile, GEAR_SHIFT * Math.sign(mood.gear));
  return profile;
}

function shifted(profile: Profile, shift: number): Profile {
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
