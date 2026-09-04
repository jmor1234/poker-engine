import { type Card, rank, suit } from "../cards.ts";
import type { Rng } from "../rng.ts";
import type { Action, LegalActions, PlayerView, PublicSeat } from "../types.ts";
import { evaluateFast } from "./evaluate-fast.ts";
import type { Profile } from "./profile.ts";
import { boardTable, chen, relative } from "./range.ts";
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
/**
 * Postflop the graded quantity is the share of a random hand the hole cards beat on this board, over
 * every live opponent. It sits higher and spreads wider than the ladder it replaced: over 13403
 * postflop decisions at the Kitchen the mean went 0.429 to 0.567 and the standard deviation 0.250 to
 * 0.289. The offset goes on the bar rather than on the grade, so preflop, which is still Chen, is
 * untouched by construction. Measured at 0.138 and moved one notch under it, which is where Sam
 * still pays off bottom pair to a half-pot bet: that is his character and a spot pins it.
 */
const POSTFLOP_SHIFT = 0.13;
/** The bar never rises above this: a hand that beats 95% of what it faces continues for any price. */
const BAR_CAP = 0.95;
/** 0.15 on the old scale, times the 1.16 the spread grew by. */
const RAISE_MARGIN = 0.17;
/** Preflop Chen is already a raise-or-fold scale, so the raise bar sits one small step above the bar. */
const PREFLOP_RAISE_MARGIN = 0.016;
/** A bot this deep may not cross STACK_CAP of the effective stack without a hand that wants the money in. */
const DEEP_STACK_BB = 20;
const STACK_CAP = 0.4;
const CAP_EXEMPT_PREFLOP = 0.65;
/** Was 0.75, "about two pair"; the same quantile of the new grading, 0.87 of postflop decisions. */
const CAP_EXEMPT_POSTFLOP = 0.92;
/** Six to one or better: the cap never refuses a call this cheap. */
const CAP_FREE_PRICE = 0.15;
const MARGINAL = 0.08;
const SHOVE_FRACTION = 0.8;
/** A bluff risks two thirds of the pot at most, and this much of the stack at most. */
const BLUFF_STACK_FRACTION = 0.4;
/**
 * The evaluator's category for a straight. A straight or better has nothing to draw to, and `outs`
 * is only defined below it: on a hand that already holds a straight every unheld rank reads as a
 * straight out. This gate is what makes the fifteen-out bound true, not a shortcut.
 */
const STRAIGHT = 4;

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
  const shift = view.board.length === 0 ? 0 : POSTFLOP_SHIFT;
  const raw = BASE + shift - BASE_LOOSENESS * profile.looseness + PRICE_WEIGHT * price * (1 - profile.stickiness) + COMMIT_WEIGHT * commit + seatShift;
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

/**
 * The hand's grade, 0..1. Preflop it is Chen (section B). Postflop it is the chance the hand is
 * ahead of everyone still in: the share of a random hand it beats on this board, raised to the
 * number of live opponents, because each of them has to be beaten and the shares multiply. On the
 * flop and the turn a hand under a straight adds what it can still draw to, `r + (1 - r) * equity`:
 * behind now, it gets there by the river that often. The two compose as probabilities rather than
 * being maxed, because "ahead" and "improves from behind" are disjoint.
 */
export function strength(view: PlayerView): number {
  const board = view.board.length;
  if (board === 0) return preflopGrade(view.holeCards);

  const hole = view.holeCards;
  const mine = evaluateFast([hole[0] as Card, hole[1] as Card, ...view.board]);
  const live = view.seats.filter((s) => s.index !== view.seat && s.status !== "folded").length;
  const ahead = relative(mine, boardTable(view.board), 1, hole) ** Math.max(1, live);
  if ((board !== 3 && board !== 4) || mine >> 20 >= STRAIGHT) return ahead;
  return ahead + (1 - ahead) * equity(outs(hole, view.board), board);
}

/**
 * Preflop: Bill Chen's score over twenty, floored at zero, plus a fraction of a Chen point so two
 * hands on the same integer are still ordered. Nothing on the board yet, so there is no range to be
 * relative to; the ordering is the range.
 */
function preflopGrade(hole: readonly Card[]): number {
  const a = hole[0] as Card;
  const b = hole[1] as Card;
  const lo = Math.min(rank(a), rank(b));
  const tie = (((lo - 2) / 12) * 0.9 + (suit(a) === suit(b) ? 0.1 : 0)) / 100;
  return Math.max(0, (chen(a, b) + tie) / 20);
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
 * Cards that do both are counted once. Only meaningful for a hand under a straight, which is what
 * the one caller gates on; under that precondition the count never passes fifteen.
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
