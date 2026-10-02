import type { Profile } from "../../src/bots/profile.ts";
import type { Action, PlayerView } from "../../src/types.ts";
import type { Script } from "./simulate.ts";

/**
 * Five heroes who are a pattern and nothing else. A profile hero runs the same brain the room runs,
 * so it answers to the same prices and is never exploitable enough for the room's reads to show up
 * over the noise; that is the maniac history in `docs/bots-design.md` under section K. A script does
 * not think at all, so the gap between the attentive room and the same room with attentiveness 0 is
 * exactly what the reads bought.
 *
 * Each one has to put money in the pot on the streets where reads act, or there is nothing to
 * measure. Every script goes through `view.legal` and nothing else, so none of them can be illegal:
 * one of `check` and `call` is always available, which is why the trailing `fold` is unreachable.
 */

/** The knobs a scripted seat carries. `decide` never sees them; `tilt` 0 keeps the seat off tilt. */
export const PATTERN_PROFILE: Profile = {
  id: "hero",
  looseness: 0.5,
  aggression: 0.5,
  bluff: 0,
  stickiness: 0.5,
  pace: 0,
  position: 0.5,
  tilt: 0,
  attentiveness: 0,
  whim: 0,
};

/**
 * Bets the minimum on every postflop street he can, calls anything, never raises and never folds. He
 * reaches showdown, he accumulates the bet count `widthOf` narrows a range by, and he cannot start a
 * raise war, so the money stays on the streets where the reads act.
 */
export const BARRELS: Script = (view: PlayerView): Action => {
  const { legal } = view;
  if (view.board.length > 0 && legal.bet) return { type: "bet", to: legal.bet.min };
  if (legal.call) return { type: "call" };
  if (legal.check) return { type: "check" };
  return { type: "fold" };
};

/** Checks when he can and calls when he cannot. Never bets, raises or folds: the fold read floors out on him. */
export const STATION: Script = (view: PlayerView): Action => (view.legal.check ? { type: "check" } : { type: "call" });

/**
 * Calls one preflop bet, folds to a re-raise, and postflop checks when he can and folds to any bet.
 * He enters pots, so the fold read has pots to work on, and gives them up, so it reads near 1.
 */
export const FOLDER: Script = (view: PlayerView): Action => {
  const { legal } = view;
  if (legal.check) return { type: "check" };
  const preflop = view.board.length === 0;
  const raises = view.bets.reduce((t, n) => t + n, 0);
  if (preflop && raises <= 1 && legal.call) return { type: "call" };
  return { type: "fold" };
};

/**
 * `STATION` on every street but the river. On the river, when a bet is legal, he bets the pot.
 * `STATION` is his control: identical everywhere else, so the gap between them is what the river bet
 * buys.
 */
export const RIVER: Script = (view: PlayerView): Action => {
  const { legal } = view;
  if (view.street === "river" && legal.bet) return { type: "bet", to: Math.min(Math.max(view.pot, legal.bet.min), legal.bet.max) };
  if (legal.check) return { type: "check" };
  if (legal.call) return { type: "call" };
  return { type: "fold" };
};

/**
 * `STATION` on every street preflop (calls any raise, never folds to one, never raises), and
 * postflop bets the pot whenever a bet is legal; facing a bet he calls, like `STATION`. Where `RIVER`
 * isolates the river bet, this isolates postflop pressure on every street it can be applied: the flop
 * and the turn as well as the river.
 */
export const PRESSURE: Script = (view: PlayerView): Action => {
  const { legal } = view;
  if (view.board.length > 0 && legal.bet) return { type: "bet", to: Math.min(Math.max(view.pot, legal.bet.min), legal.bet.max) };
  if (legal.check) return { type: "check" };
  if (legal.call) return { type: "call" };
  return { type: "fold" };
};

/**
 * Preflop he raises all in whenever a raise or bet is legal (`legal.raise.max` or `legal.bet.max`),
 * and calls whenever he faces one instead. Postflop never happens for him except when he is called:
 * checked to, he checks; facing a bet, he calls. His control is `STATION`, identical to him except
 * for the shove: the gap between them is what shoving buys against short-stacked opponents.
 */
export const SHOVE: Script = (view: PlayerView): Action => {
  const { legal } = view;
  if (view.board.length === 0) {
    if (legal.raise) return { type: "raise", to: legal.raise.max };
    if (legal.bet) return { type: "bet", to: legal.bet.max };
    if (legal.call) return { type: "call" };
    if (legal.check) return { type: "check" };
    return { type: "fold" };
  }
  if (legal.check) return { type: "check" };
  if (legal.call) return { type: "call" };
  return { type: "fold" };
};

/**
 * Preflop, whenever a raise is legal, he raises to three times the current bet (three big blinds
 * unopened), clamped to the legal range, whatever he holds, so every pot he is in is a raise war until
 * someone is all in; facing an all-in he calls. Postflop he is `STATION`. `STATION` is his control: the
 * gap between them is what blind re-raising buys against a room, which is what a room that folds what
 * it already put in gives away.
 */
export const RERAISE: Script = (view: PlayerView): Action => {
  const { legal } = view;
  if (view.board.length === 0 && legal.raise) {
    return { type: "raise", to: Math.min(Math.max(view.currentBet * 3, legal.raise.min), legal.raise.max) };
  }
  if (legal.check) return { type: "check" };
  if (legal.call) return { type: "call" };
  return { type: "fold" };
};

/** The seven, by name, for the study and the tests. */
export const PATTERNS: Readonly<Record<string, Script>> = { BARRELS, STATION, FOLDER, RIVER, PRESSURE, SHOVE, RERAISE };
