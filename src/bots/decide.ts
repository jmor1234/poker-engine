import { type Card, rank, suit } from "../cards.ts";
import { evaluate } from "../evaluate.ts";
import type { Rng } from "../rng.ts";
import type { Action, LegalActions, PlayerView, PublicSeat } from "../types.ts";
import type { Profile } from "./profile.ts";

export interface Decision {
  action: Action;
  thinkMs: number;
}

/** Bar constants. Tuned against the spot tests in test/bots.test.ts; see docs/bots-design.md. */
const BASE = 0.395;
const BASE_LOOSENESS = 0.28;
const PRICE_WEIGHT = 0.05;
const COMMIT_WEIGHT = 1.15;
const RAISE_MARGIN = 0.15;
/** Preflop Chen is already a raise-or-fold scale, so the raise bar sits one small step above the bar. */
const PREFLOP_RAISE_MARGIN = 0.016;
/** Preflop, a bot with this much may not put more than STACK_CAP of its stack in. */
const DEEP_STACK_BB = 20;
const STACK_CAP = 0.4;
const STACK_CAP_EXEMPT = 0.78;
const MARGINAL = 0.08;
const SHOVE_FRACTION = 0.8;

/**
 * One decision: grade the hand, price the call, and answer to both. The bar rises with the price of
 * continuing and with how much of the stack the call costs, which is what keeps a medium hand out of
 * a big pot. Always legal.
 */
export function decide(profile: Profile, view: PlayerView, rng: Rng): Decision {
  const legal = view.legal;
  const me = view.seats[view.seat] as PublicSeat;
  const toCall = legal.call ? legal.call.to - me.streetCommitted : 0;
  const s = strength(view);

  const price = toCall > 0 ? toCall / (view.pot + toCall) : 0;
  const commit = toCall > 0 ? toCall / me.stack : 0;
  const bar = BASE - BASE_LOOSENESS * profile.looseness + PRICE_WEIGHT * price * (1 - profile.stickiness) + COMMIT_WEIGHT * commit;
  const raiseBar = bar + (view.board.length === 0 ? PREFLOP_RAISE_MARGIN : RAISE_MARGIN);

  const marginal = Math.abs(s - bar) < MARGINAL || Math.abs(s - raiseBar) < MARGINAL;
  const thinkMs = Math.round(400 + 1200 * profile.pace + rng.int(300) + (marginal ? rng.int(3000 * profile.pace) : 0));
  const decision = (action: Action): Decision => ({ action, thinkMs });

  if (s < bar) {
    if (toCall === 0 && legal.bet && canBluff(view) && rng.next() < profile.bluff) {
      return decision({ type: "bet", to: size(view, me, target(view), legal.bet) });
    }
    return decision(legal.check ? { type: "check" } : { type: "fold" });
  }

  if (s >= raiseBar && rng.next() < profile.aggression) {
    const raise = legal.bet ?? legal.raise;
    if (raise) {
      const to = size(view, me, target(view), raise);
      if (!breaksStackCap(view, me, s, to)) return decision({ type: legal.bet ? "bet" : "raise", to });
    }
  }
  if (legal.check) return decision({ type: "check" });
  if (legal.call && !breaksStackCap(view, me, s, legal.call.to)) return decision({ type: "call" });
  return decision({ type: "fold" });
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

/** Bill Chen's published starting hand score, before scaling. Rounded half up, so 7-2o is -1. */
export function chen(a: Card, b: Card): number {
  const hi = Math.max(rank(a), rank(b));
  const lo = Math.min(rank(a), rank(b));
  const high = ({ 14: 10, 13: 8, 12: 7, 11: 6 } as Record<number, number>)[hi] ?? hi / 2;
  let s = hi === lo ? Math.max(5, high * 2) : high;
  if (suit(a) === suit(b)) s += 2;
  if (hi !== lo) {
    const gap = hi - lo - 1;
    s -= [0, 1, 2, 4][gap] ?? 5;
    if (gap <= 1 && hi < 12) s += 1;
  }
  return Math.round(s);
}

/**
 * 0..1. Preflop the Chen score over 20. Postflop the made-hand category, with pairs graded against
 * the board because that is where the bar lives, plus a kicker tie-break.
 */
export function strength(view: PlayerView): number {
  const [a, b] = view.holeCards;
  if (view.board.length === 0) return Math.max(0, chen(a, b) / 20);

  const r = evaluate([a, b, ...view.board]);
  const cat = r >> 20;
  if (cat === 0) return 0.15;
  if (cat > 1) return [0.75, 0.82, 0.88, 0.92, 0.97, 0.98, 0.99][cat - 2] as number;

  const paired = (r >> 16) & 0xf;
  const kicker = (r >> 12) & 0xf;
  const board = [...new Set(view.board.map(rank))].sort((x, y) => y - x);
  const base = paired >= (board[0] as number) ? 0.65 : paired === board[1] ? 0.5 : 0.4;
  return base + ((kicker - 2) / 12) * 0.05;
}

/** Postflop, checked to, at most two opponents still in the hand. A bluff never fires into a bet. */
function canBluff(view: PlayerView): boolean {
  if (view.board.length === 0) return false;
  return view.seats.filter((s) => s.index !== view.seat && s.status !== "folded").length <= 2;
}

/** The unsnapped street total the bot wants to make it. */
function target(view: PlayerView): number {
  if (view.board.length === 0) {
    if (view.currentBet > view.bigBlind) return view.currentBet * 3;
    const limpers = view.seats.filter((s) => s.index !== view.seat && s.streetCommitted === view.bigBlind).length;
    return view.bigBlind * (3 + Math.max(0, limpers - (view.legal.check ? 0 : 1)));
  }
  if (view.currentBet === 0) return Math.round((view.pot * 2) / 3);
  return Math.round(view.currentBet * 2.5);
}

/** Snap to the nearest half blind, shove rather than leave crumbs, then clamp to what is legal. */
function size(view: PlayerView, me: PublicSeat, to: number, r: { min: number; max: number }): number {
  const step = view.bigBlind / 2;
  const snapped = Math.round(Math.round(to / step) * step);
  const allIn = me.streetCommitted + me.stack;
  const chosen = snapped > SHOVE_FRACTION * allIn ? r.max : snapped;
  return Math.max(r.min, Math.min(r.max, chosen));
}

/** Preflop, a deep bot may not put more than 40% of its stack in without a hand that wants the stack. */
function breaksStackCap(view: PlayerView, me: PublicSeat, s: number, to: number): boolean {
  if (view.board.length > 0 || s >= STACK_CAP_EXEMPT) return false;
  if (me.stack < DEEP_STACK_BB * view.bigBlind) return false;
  const startingStack = me.stack + me.handCommitted;
  return me.handCommitted + (to - me.streetCommitted) > STACK_CAP * startingStack;
}
