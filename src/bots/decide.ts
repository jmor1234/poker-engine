import { type Card, rank, suit } from "../cards.ts";
import { evaluate } from "../evaluate.ts";
import type { Rng } from "../rng.ts";
import type { Action, LegalActions, PlayerView, PublicSeat } from "../types.ts";
import type { Profile } from "./profile.ts";
import { AGGRESSION_WEIGHT, aggressionOf, BLUFF_READ_WEIGHT, foldToPressureOf, READ_WEIGHT, type Reads, vpipOf } from "./reads.ts";

export interface Decision {
  action: Action;
  thinkMs: number;
}

/** Bar constants. Tuned against the spot tests in test/bots.test.ts; see docs/bots-design.md. */
const BASE = 0.395;
const BASE_LOOSENESS = 0.28;
const PRICE_WEIGHT = 0.2;
const COMMIT_WEIGHT = 1.15;
/** The full shift from the worst seat to the best, worth one Chen point preflop. */
const POSITION_WEIGHT = 0.05;
/** The bar never rises above this, so a hand of 0.92 (a flush) continues for any price. */
const BAR_CAP = 0.9;
const RAISE_MARGIN = 0.15;
/** Preflop Chen is already a raise-or-fold scale, so the raise bar sits one small step above the bar. */
const PREFLOP_RAISE_MARGIN = 0.016;
/** A bot this deep may not cross STACK_CAP of the effective stack without a hand that wants the money in. */
const DEEP_STACK_BB = 20;
const STACK_CAP = 0.4;
const CAP_EXEMPT_PREFLOP = 0.65;
const CAP_EXEMPT_POSTFLOP = 0.75;
/** Six to one or better: the cap never refuses a call this cheap. */
const CAP_FREE_PRICE = 0.15;
const MARGINAL = 0.08;
const SHOVE_FRACTION = 0.8;
/** A bluff risks two thirds of the pot at most, and this much of the stack at most. */
const BLUFF_STACK_FRACTION = 0.4;
/** A hand whose hole cards add nothing to the board. */
const NOTHING = 0.15;
/** A pocket pair over the board sits in its own band above top pair, ordered by its own rank. */
const OVERPAIR = 0.7;
const OVERPAIR_TIE = 0.05;
/** The board made trips, a house or quads by itself: the hand is worth the kicker the hole cards play. */
const BOARD_MADE = 0.5;
const BOARD_MADE_KICKER = 0.4;
/**
 * A straight or better has nothing to draw to, and `outs` is only defined below it: on a hand that
 * already holds a straight every unheld rank reads as a straight out. This gate is what makes the
 * fifteen-out bound true, not a shortcut.
 */
const DRAW_SKIP = 0.88;

/**
 * One decision: grade the hand, price the call, and answer to both. The bar rises with the price of
 * continuing and with how much of the stack the call costs, which is what keeps a medium hand out of
 * a big pot. Always legal.
 */
export function decide(profile: Profile, view: PlayerView, rng: Rng, reads: Reads = {}): Decision {
  const legal = view.legal;
  const me = view.seats[view.seat] as PublicSeat;
  const toCall = legal.call ? legal.call.to - me.streetCommitted : 0;
  const s = strength(view);

  const price = toCall > 0 ? toCall / (view.pot + toCall) : 0;
  // the share of what is still at risk, so commit stays inside [0, 1]: a seat with as much in as the
  // effective stack has nothing left to risk and reads 0, not a floored denominator's huge number
  const atRisk = Math.max(0, effectiveStack(view, me) - me.handCommitted);
  const commit = atRisk > 0 ? Math.min(toCall, atRisk) / atRisk : 0;
  // normalised by the opponents dealt in, so the shift measures the seat and does not jump back to
  // the full point once the field folds
  const seatShift = POSITION_WEIGHT * profile.position * (behind(view) / Math.max(1, view.seats.length - 1));
  const raw = BASE - BASE_LOOSENESS * profile.looseness + PRICE_WEIGHT * price * (1 - profile.stickiness) + COMMIT_WEIGHT * commit + seatShift;
  const clamp = (x: number) => Math.min(Math.max(x, 0), BAR_CAP);
  const bar = clamp(raw + readShiftOf(profile, view, reads));
  // the read moves what the bot will call and not what it will raise: a wide bettor is a reason to
  // pay off lighter, and never a reason to raise thinner into someone who does not fold. A tight
  // bettor's credit does lift the raise bar with the bar, so a hand the bot cannot call is never raised
  const raiseBar = Math.max(clamp(raw), bar) + (view.board.length === 0 ? PREFLOP_RAISE_MARGIN : RAISE_MARGIN);

  const marginal = Math.abs(s - bar) < MARGINAL || Math.abs(s - raiseBar) < MARGINAL;
  const thinkMs = Math.round(400 + 1200 * profile.pace + rng.int(300) + (marginal ? rng.int(3000 * profile.pace) : 0));
  const decision = (action: Action): Decision => ({ action, thinkMs });

  if (s >= raiseBar && rng.next() < profile.aggression) {
    const raise = legal.bet ?? legal.raise;
    if (raise) {
      const to = size(view, target(view), raise, me);
      if (!breaksStackCap(view, me, s, to)) return decision({ type: legal.bet ? "bet" : "raise", to });
    }
  }

  if (toCall === 0 && legal.bet && s < raiseBar && canBluff(view) && rng.next() < profile.bluff * bluffScaleOf(profile, view, reads)) {
    const to = size(view, bluffTarget(view, me), legal.bet);
    if (!breaksStackCap(view, me, s, to)) return decision({ type: "bet", to });
  }

  if (s < bar) return decision(legal.check ? { type: "check" } : { type: "fold" });
  if (legal.check) return decision({ type: "check" });
  if (legal.call && (price <= CAP_FREE_PRICE || !breaksStackCap(view, me, s, legal.call.to))) {
    return decision({ type: "call" });
  }
  return decision({ type: "fold" });
}

/**
 * Opponents still to act after this seat, up to and including the last to act: the button postflop,
 * the big blind preflop. Zero once a raise is faced, because the view records nobody's earlier
 * action, so seat order is only a true count of who is left before anyone has raised.
 */
export function behind(view: PlayerView): number {
  const preflop = view.board.length === 0;
  if (preflop ? view.currentBet !== view.bigBlind : view.currentBet !== 0) return 0;
  const n = view.seats.length;
  const last = preflop ? (view.button + 2) % n : view.button;
  if (last === view.seat) return 0;
  let count = 0;
  for (let i = 1; i < n; i++) {
    const seat = (view.seat + i) % n;
    if ((view.seats[seat] as PublicSeat).status === "active") count++;
    if (seat === last) break;
  }
  return count;
}

/**
 * How far the read moves this bot's bar. The read is on one player, the seat that made the last bet
 * or raise on this street, because that is the seat whose money the bot has to answer. No bet faced
 * means nothing to read, so an unopened or limped preflop pot and a checked-around street are 0; so
 * is a street the bot itself opened, since being re-raised puts someone else in the aggressor's seat.
 * The aggressor is measured against the whole table, this bot included, because the table's norm is
 * everyone at it and a read is about who deviates from the room rather than about the room's own
 * level: where everyone plays alike the shift is 0 whatever that level is. An aggressor looser than
 * the table lowers the bar, a tighter one raises it.
 *
 * Two readings, each its own term added to the other and never averaged with it: how often the
 * bettor enters a pot, and how often their decisions are bets and raises. A player who enters few
 * pots but fires at every one of them reads as a bettor to call lighter, which the first reading
 * alone cannot see.
 */
export function readShiftOf(profile: Profile, view: PlayerView, reads: Reads): number {
  const aggressor = view.aggressor;
  if (aggressor === undefined || aggressor === view.seat) return 0;
  const bettor = (view.seats[aggressor] as PublicSeat).playerId;
  const deviation = (of: Reading) => meanRead(view.seats, reads, of) - of(reads, bettor);
  return profile.attentiveness * (READ_WEIGHT * deviation(vpipOf) + AGGRESSION_WEIGHT * deviation(aggressionOf));
}

/** One reading of one player, the shape every reading in `reads.ts` has. */
type Reading = (reads: Reads, playerId: string) => number;

/** The level a set of seats plays one reading at: its mean over them. The comparison point every read is a deviation from. */
function meanRead(seats: readonly PublicSeat[], reads: Reads, of: Reading): number {
  return seats.reduce((total, s) => total + of(reads, s.playerId), 0) / seats.length;
}

/**
 * What the read does to this bot's own bluff frequency, as a multiplier on its `bluff` knob. The
 * reading is on the players who would have to fold, the opponents still active, which is the set
 * `canBluff` already gates on: an all-in seat cannot be bluffed and a folded one is not there. They
 * are measured against the whole table the same way the bar's readings are, so a room where everyone
 * folds alike is no reason to fire more, and a bot with `bluff` 0 still never bluffs whatever it
 * reads. Clamped, so no field can double a bot's bluffing or switch it off.
 */
export function bluffScaleOf(profile: Profile, view: PlayerView, reads: Reads): number {
  const live = view.seats.filter((s) => s.index !== view.seat && s.status === "active");
  if (live.length === 0) return 1;
  const scale = 1 + BLUFF_READ_WEIGHT * profile.attentiveness * (meanRead(live, reads, foldToPressureOf) - meanRead(view.seats, reads, foldToPressureOf));
  return Math.min(Math.max(scale, 0.5), 1.5);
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
 * The hand's grade, 0..1. On the flop and the turn a straight or flush draw is graded as what it is
 * worth, its chance of getting there by the river, on the same scale as a made hand: that is what
 * makes the existing bar price a draw and the existing aggression branch bet it. The higher of the
 * two, never the sum, so a small pair with a flush draw is graded as the flush draw and top pair
 * with one is still top pair.
 */
export function strength(view: PlayerView): number {
  const m = made(view);
  const board = view.board.length;
  if ((board !== 3 && board !== 4) || m >= DRAW_SKIP) return m;
  return Math.max(m, NOTHING + equity(outs(view.holeCards, view.board), board));
}

/** The chance a count of outs gets there: two cards to come on the flop, one on the turn. */
function equity(count: number, board: number): number {
  if (board === 4) return count / 46;
  return 1 - (1 - count / 47) * (1 - count / 46);
}

/**
 * Cards that make a straight, a flush or a straight flush the hole cards are part of. A count over
 * thirteen ranks and four suits, never an enumeration through the evaluator: this runs on nearly
 * every postflop decision, and the enumeration lives in the test as the oracle.
 *
 * A flush out is a card of a suit the hand holds exactly four of with at least one in the hole. A
 * straight out is a rank that makes the hand a higher straight than the board would make with the
 * same card, and in the suit of a four-card board flush it makes that flush instead, so it is dead.
 * Cards that do both are counted once. Only meaningful for a hand under a straight (the one caller
 * gates on DRAW_SKIP); under that precondition the count never passes fifteen.
 */
export function outs(hole: readonly Card[], board: readonly Card[]): number {
  const cards = [...hole, ...board];
  const suits = [0, 0, 0, 0];
  const boardSuits = [0, 0, 0, 0];
  for (const c of board) boardSuits[suit(c)] = (boardSuits[suit(c)] as number) + 1;
  for (const c of cards) suits[suit(c)] = (suits[suit(c)] as number) + 1;
  const flushSuit = suits.findIndex((n, s) => n === 4 && hole.some((c) => suit(c) === s));
  const dead = boardSuits.includes(4) ? 1 : 0;

  const held = new Set(cards.map(rank));
  const boardRanks = new Set(board.map(rank));
  let straightRanks = 0;
  for (let r = 2; r <= 14; r++) {
    if (!held.has(r) && topStraight(held, r) > topStraight(boardRanks, r)) straightRanks++;
  }

  return (4 - dead) * straightRanks + (flushSuit >= 0 ? 9 - straightRanks : 0);
}

/** The highest straight in `ranks` plus one more, wheel included, or 0 for none. */
function topStraight(ranks: ReadonlySet<number>, extra: number): number {
  const has = (r: number) => (r === 1 ? ranks.has(14) || extra === 14 : ranks.has(r) || r === extra);
  for (let high = 14; high >= 5; high--) {
    if (has(high) && has(high - 1) && has(high - 2) && has(high - 3) && has(high - 4)) return high;
  }
  return 0;
}

/**
 * What the hole cards have made, 0..1. Preflop the Chen score over twenty, plus a fraction of a Chen
 * point so two hands on the same integer are still ordered. Postflop the made hand's category, but
 * only the part of it the hole cards made: a pair the board holds by itself is worth what high card
 * is worth, trips, a house or quads it holds by itself are worth the kicker the hole cards play, and
 * a hand the board outright beats is nothing.
 */
export function made(view: PlayerView): number {
  const [a, b] = view.holeCards;
  if (view.board.length === 0) {
    const lo = Math.min(rank(a), rank(b));
    const tie = (((lo - 2) / 12) * 0.9 + (suit(a) === suit(b) ? 0.1 : 0)) / 100;
    return Math.max(0, (chen(a, b) + tie) / 20);
  }

  const r = evaluate([a, b, ...view.board]);
  if (view.board.length === 5 && evaluate(view.board) >= r) return NOTHING;

  const hole = [rank(a), rank(b)];
  const pocket = hole[0] === hole[1];
  // duplicates kept: a pair of fives on 8-8-5 is bottom pair, not second pair
  const board = view.board.map(rank).sort((x, y) => y - x);
  const mine = (rk: number) => hole.includes(rk);
  const first = (r >> 16) & 0xf;
  const second = (r >> 12) & 0xf;
  const third = (r >> 8) & 0xf;

  switch (r >> 20) {
    case 0:
      return NOTHING;
    case 1:
      return mine(first) ? pairValue(first, second, board, pocket) : NOTHING;
    case 2: {
      if (mine(first) && mine(second)) return 0.75;
      const paired = mine(first) ? first : mine(second) ? second : 0;
      if (!paired) return NOTHING;
      const rest = hole.filter((h) => h !== paired);
      return pairValue(paired, rest.length ? Math.max(...rest) : paired, board, pocket);
    }
    case 3:
      return mine(first) ? 0.82 : boardMade([second, third], hole);
    case 4:
      return 0.88;
    case 5:
      return 0.92;
    case 6:
      return mine(first) || mine(second) ? 0.97 : boardMade([], hole);
    case 7:
      return mine(first) ? 0.98 : boardMade([second], hole);
    default:
      return 0.99;
  }
}

/**
 * One pair, graded against the board because that is where the bar lives, plus a tie-break. A pocket
 * pair has no kicker of its own, so it is ordered by its own rank: A-A beats K-K on the same board,
 * and over the board it sits in the overpair band rather than sharing one with top pair.
 */
function pairValue(paired: number, kicker: number, board: number[], pocket: boolean): number {
  if (pocket) {
    if (paired > (board[0] as number)) return OVERPAIR + ((paired - 2) / 12) * OVERPAIR_TIE;
    kicker = paired;
  }
  const base = paired >= (board[0] as number) ? 0.65 : paired === board[1] ? 0.5 : 0.4;
  return base + ((kicker - 2) / 12) * 0.05;
}

/**
 * The board made the trips, house or quads by itself. What the hole cards own is the kicker that
 * plays, if one does: an ace beside board quads is a real hand, a deuce is the bottom of the band.
 */
function boardMade(kickers: number[], hole: number[]): number {
  const plays = kickers.filter((k) => hole.includes(k));
  if (plays.length === 0) return NOTHING;
  return BOARD_MADE + BOARD_MADE_KICKER * ((Math.max(...plays) - 2) / 12);
}

/** Postflop, checked to, at most two opponents who can still act. A bluff never fires into a bet. */
function canBluff(view: PlayerView): boolean {
  if (view.board.length === 0) return false;
  return view.seats.filter((s) => s.index !== view.seat && s.status === "active").length <= 2;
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

/** A bluff is a bet, not a stack: two thirds of the pot, and never more than 40% of what is left. */
function bluffTarget(view: PlayerView, me: PublicSeat): number {
  return Math.min(Math.round((view.pot * 2) / 3), Math.round(BLUFF_STACK_FRACTION * me.stack));
}

/**
 * Snap to the nearest half blind, then clamp to what is legal. With a seat given, a size close
 * enough to the whole stack becomes the shove, because a person shoves rather than leaving crumbs;
 * a bluff passes no seat and is never promoted.
 */
function size(view: PlayerView, to: number, r: { min: number; max: number }, me?: PublicSeat): number {
  const step = view.bigBlind / 2;
  const snapped = Math.round(Math.round(to / step) * step);
  const allIn = me ? me.streetCommitted + me.stack : Infinity;
  const chosen = snapped > SHOVE_FRACTION * allIn ? r.max : snapped;
  return Math.max(r.min, Math.min(r.max, chosen));
}

/**
 * This seat's starting stack, `me.stack + me.handCommitted`, bounded by the largest starting stack
 * among opponents who have not folded. An all-in opponent counts, and counts for the whole shove:
 * its `stack` is zero and its `handCommitted` is what it put in. Both stack-relative measures in the
 * brain read this, so a 400 big blind seat against 150 big blind opponents answers to 150, which is
 * the money there is to play for. It is not the most the seat can win or lose: it ignores dead money
 * from folded seats and sums nothing multiway, so three 150 big blind opponents still read 150.
 */
export function effectiveStack(view: PlayerView, me: PublicSeat): number {
  const mine = me.stack + me.handCommitted;
  const opponents = view.seats.filter((s) => s.index !== view.seat && s.status !== "folded");
  if (opponents.length === 0) return mine;
  return Math.min(mine, Math.max(...opponents.map((s) => s.stack + s.handCommitted)));
}

/**
 * The stack cap, on every street and on the bot's own bets as well as its calls: a deep bot may not
 * cross 40% of the effective stack unless the hand wants the money in. It gates the crossing, not
 * staying: a bot already past the cap is not folded by it.
 */
function breaksStackCap(view: PlayerView, me: PublicSeat, s: number, to: number): boolean {
  if (s >= (view.board.length === 0 ? CAP_EXEMPT_PREFLOP : CAP_EXEMPT_POSTFLOP)) return false;
  const startingStack = effectiveStack(view, me);
  if (startingStack < DEEP_STACK_BB * view.bigBlind) return false;
  const cap = STACK_CAP * startingStack;
  if (me.handCommitted >= cap) return false;
  return me.handCommitted + (to - me.streetCommitted) > cap;
}
