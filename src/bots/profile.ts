/** A personality is a config over the one decision function. Both knobs are in [0, 1]. */
export interface Profile {
  id: string;
  /** How wide a range of hands they play. 0 plays only premiums, 1 plays almost anything. */
  looseness: number;
  /** How often they bet or raise rather than check or call when they do play. */
  aggression: number;
}

export function validateProfile(p: Profile): Profile {
  for (const k of ["looseness", "aggression"] as const) {
    if (!(p[k] >= 0 && p[k] <= 1)) throw new Error(`${p.id}: ${k} must be in [0, 1]`);
  }
  return p;
}
