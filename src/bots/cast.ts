import { type Profile, validateProfile } from "./profile.ts";

/** A regular: a profile with a name and the one line that has to be true of its play. */
export interface CastMember extends Profile {
  name: string;
  blurb: string;
}

/**
 * The Kitchen Table's five regulars, in seat order 1..5. Ids are persisted identity: they sit in
 * every saved hand record and `resume` refuses a record whose seat ids differ. Changing one is a
 * migration, not an edit.
 */
export const CAST: readonly CastMember[] = [
  {
    id: "bot-mel",
    name: "Mel",
    blurb: "Folds all night and shows you aces when she finally plays.",
    looseness: 0.1,
    aggression: 0.3,
    bluff: 0,
    stickiness: 0.2,
    pace: 0.35,
    position: 0.8,
    tilt: 0.6,
  },
  {
    id: "bot-doyle",
    name: "Doyle",
    blurb: "Raises when he plays and plays only what he can raise.",
    looseness: 0.4,
    aggression: 0.8,
    bluff: 0.1,
    stickiness: 0.4,
    pace: 0.45,
    position: 0.7,
    tilt: 0.3,
  },
  {
    id: "bot-rita",
    name: "Rita",
    blurb: "Solid, patient, hard to read.",
    looseness: 0.55,
    aggression: 0.5,
    bluff: 0.08,
    stickiness: 0.5,
    pace: 0.6,
    position: 0.9,
    tilt: 0.1,
  },
  {
    id: "bot-sam",
    name: "Sam",
    blurb: "Will call you down with anything that touched the board.",
    looseness: 0.7,
    aggression: 0.15,
    bluff: 0.03,
    stickiness: 0.75,
    pace: 0.15,
    position: 0.1,
    tilt: 0.4,
  },
  {
    id: "bot-yuki",
    name: "Yuki",
    blurb: "Bets, bets again, and sometimes has it.",
    looseness: 0.95,
    aggression: 0.85,
    bluff: 0.25,
    stickiness: 0.4,
    pace: 0.2,
    position: 0.3,
    tilt: 1,
  },
];

CAST.forEach(validateProfile);
