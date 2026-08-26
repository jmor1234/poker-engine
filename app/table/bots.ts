import { CAST, type CastMember } from "../../src/bots/cast";

/** What the table screen needs of a bot: a profile to play with and a name to show. */
export type Bot = CastMember;

/** The five regulars, in seat order 1..5. */
export const BOTS: readonly Bot[] = CAST;
