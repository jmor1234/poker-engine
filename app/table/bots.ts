import { type Profile, validateProfile } from "../../src/bots/profile";

/** A baseline profile with something to call it. Blurbs and art are a later increment. */
export type Bot = Profile & { name: string };

/** The five regulars, in seat order 1..5. Ids are persisted identity; changing one is a migration. */
export const BOTS: readonly Bot[] = [
  { id: "bot-mel", name: "Mel", looseness: 0.1, aggression: 0.3, bluff: 0, stickiness: 0.2, pace: 0.35 },
  { id: "bot-doyle", name: "Doyle", looseness: 0.3, aggression: 0.8, bluff: 0.1, stickiness: 0.4, pace: 0.45 },
  { id: "bot-rita", name: "Rita", looseness: 0.45, aggression: 0.5, bluff: 0.08, stickiness: 0.5, pace: 0.6 },
  { id: "bot-sam", name: "Sam", looseness: 0.7, aggression: 0.15, bluff: 0.03, stickiness: 0.9, pace: 0.15 },
  { id: "bot-yuki", name: "Yuki", looseness: 0.85, aggression: 0.85, bluff: 0.25, stickiness: 0.4, pace: 0.2 },
];

BOTS.forEach(validateProfile);
