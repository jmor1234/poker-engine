/** A personality is a config over the one decision function. Every knob is in [0, 1]. */
export interface Profile {
  id: string;
  /** How wide a range of hands they play. 0 plays only premiums, 1 plays almost anything. */
  looseness: number;
  /** How often they raise rather than call once the hand clears the bar. */
  aggression: number;
  /** Chance of betting a weak hand when checked to postflop. */
  bluff: number;
  /** How little the price of a call moves the bar. 1 halves the price. */
  stickiness: number;
  /** 0 acts instantly, 1 is slow and tanks on close decisions. */
  pace: number;
  /** How much the seat moves the bar on an opening decision. 0 never looks at the seat. */
  position: number;
  /** How hard and how long a big loss shifts play. 0 never tilts. */
  tilt: number;
  /** How much a read on the opponents moves the bar. 0 never adjusts to anyone. */
  attentiveness: number;
  /** How often this character does something its own style would not: a close call gone the other way, a bluff
   * raise, a loose open, a gear change with no loss behind it. 0 never deviates. */
  whim: number;
}

export const PROFILE_KNOBS = ["looseness", "aggression", "bluff", "stickiness", "pace", "position", "tilt", "attentiveness", "whim"] as const;

export function validateProfile(p: Profile): Profile {
  for (const k of PROFILE_KNOBS) {
    if (!(p[k] >= 0 && p[k] <= 1)) throw new Error(`${p.id}: ${k} must be in [0, 1]`);
  }
  return p;
}
