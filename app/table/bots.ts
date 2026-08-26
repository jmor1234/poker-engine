import { type Profile, validateProfile } from "../../src/bots/profile";

/** A baseline profile with something to call it. Characters, timing and art are a later increment. */
export type Bot = Profile & { name: string };

/** The five bots, in seat order 1..5. Both knobs are spread across their range so the table plays visibly differently. */
export const BOTS: readonly Bot[] = [
  { id: "bot-mel", name: "Mel", looseness: 0.12, aggression: 0.2 },
  { id: "bot-doyle", name: "Doyle", looseness: 0.35, aggression: 0.75 },
  { id: "bot-rita", name: "Rita", looseness: 0.5, aggression: 0.45 },
  { id: "bot-sam", name: "Sam", looseness: 0.7, aggression: 0.15 },
  { id: "bot-yuki", name: "Yuki", looseness: 0.92, aggression: 0.85 },
];

BOTS.forEach(validateProfile);
