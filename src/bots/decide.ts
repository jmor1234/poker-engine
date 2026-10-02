import { type Card, rank, suit } from "../cards.ts";
import type { Rng } from "../rng.ts";
import type { Action, LegalActions, PlayerView, PublicSeat } from "../types.ts";
import { evaluateFast } from "./evaluate-fast.ts";
import { preflopEquity } from "./preflop-equity.ts";
import { rangeEquity } from "./preflop-range-equity.ts";
import type { Profile } from "./profile.ts";
import { boardTable, orderKey, relative, reraiseWidth, widthOf } from "./range.ts";
import { BLUFF_READ_WEIGHT, foldToPressureOf, type Reads, vpipOf } from "./reads.ts";

export interface Decision {
  action: Action;
  thinkMs: number;
  /** Set when a whim play fired: "flip" is play 1 (the soft line going the other way), "bluffRaise" is
   * play 2, "whimOpen" is play 3. Undefined on every other decision, priced all-in calls included. A
   * diagnostic only; `decide` plays exactly the same hand whether or not a caller reads it. */
  whim?: "flip" | "bluffRaise" | "whimOpen";
}

/** Bar constants. Tuned against the spot tests in test/bots.test.ts; see docs/bots-design.md. */
const BASE = 0.395;
const BASE_LOOSENESS = 0.28;
/** Preflop only: Chen is not a probability, so there the price is a nudge and not the number itself. */
const PRICE_WEIGHT = 0.2;
/**
 * `commit` is the share of the effective stack the call risks, so at 1.15 a call for half the stack
 * asks for 0.575 more certainty on top of the price: that is what stops a bot stacking off with a coin
 * flip. It double-counts the price only in that both rise with `toCall`; the price is the part a pot
 * decides and `commit` is the part a stack decides. It protects the streets still to come, so from the
 * turn on, where at most one remains, it does not apply and the call is the price alone.
 */
const COMMIT_WEIGHT = 1.15;
/** The full shift from the worst seat to the best, worth one Chen point preflop. */
const POSITION_WEIGHT = 0.05;
/** How much of the price a sticky player waves away: at stickiness 1 half of it, never all of it. */
const STICKY = 0.5;
/** What a tight player wants over break-even, and a loose one gives up. */
const EDGE = 0.15;
/** Checked to, a hand is bet when it is ahead of what the callers represent this often, less `EDGE * looseness`. */
const VALUE_FLOOR = 0.6;
/** The bar never rises above this: a hand that beats 95% of what it faces continues for any price. */
const BAR_CAP = 0.95;
/** The extra certainty a raise wants over a call. */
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
/** A short stack's raise is a shove: at or below this many big blinds effective, any preflop raise goes to the max. */
const PUSH_BB = 12;
/**
 * The preflop bar drops as the table shrinks: `SHORT_HANDED * (5 - opponents) / 4`, zero at six seats
 * (five opponents) and its full value heads up. Calibrated in docs/bots-design.md section K, "The shover".
 */
const SHORT_HANDED = 0.2;
/** A bluff risks two thirds of the pot at most, and this much of the stack at most. */
const BLUFF_STACK_FRACTION = 0.4;
/**
 * The evaluator's category for a straight. A straight or better has nothing to draw to, and `outs`
 * is only defined below it: on a hand that already holds a straight every unheld rank reads as a
 * straight out. This gate is what makes the fifteen-out bound true, not a shortcut.
 */
const STRAIGHT = 4;

/**
 * One decision: grade the hand, price the call, and answer to both. Postflop the grade is the chance
 * the hand is ahead, so the bar is the price it has to beat, raised by how much of the stack the call
 * costs, which is what keeps a medium hand out of a big pot. Preflop the grade is Chen, so the bar
 * there is the authored one. From the turn on there is at most one street left to protect, so the
 * commitment term is dropped and the call is exempt from the stack cap: a turn or river decision is a
 * pot-odds decision. Always legal.
 */
export function decide(profile: Profile, view: PlayerView, rng: Rng, reads: Reads = {}): Decision {
  const legal = view.legal;
  const me = view.seats[view.seat] as PublicSeat;
  const toCall = legal.call ? legal.call.to - me.streetCommitted : 0;
  const preflop = view.board.length === 0;
  const price = toCall > 0 ? toCall / (view.pot + toCall) : 0;

  // Rule 1, the all-in call is priced. Preflop, short (effective stack under DEEP_STACK_BB, the same
  // line the stack cap already draws between short and deep) and the call closes the betting, Chen is
  // not a probability and has nothing to say about pot odds: price the call against table equity
  // instead, the postflop bar's shape with the same personality margins, no commitment term (no street
  // is left to protect) and no cap. This replaces the whole preflop decision; raising is not a
  // question when the call closes the betting.
  if (preflop && toCall > 0 && effectiveStack(view, me) < DEEP_STACK_BB * view.bigBlind && callCloses(view, me, toCall)) {
    const hole = view.holeCards;
    const eq = preflopEquity(hole[0] as Card, hole[1] as Card);
    const shoveBar = price * (1 - STICKY * profile.stickiness) + EDGE * (1 - profile.looseness);
    const marginal = Math.abs(eq - shoveBar) < MARGINAL;
    const thinkMs = Math.round(400 + 1200 * profile.pace + rng.int(300) + (marginal ? rng.int(3000 * profile.pace) : 0));
    return { action: eq >= shoveBar ? { type: "call" } : { type: "fold" }, thinkMs };
  }

  // Rule 4, the re-raised pot. Preflop, facing a 3-bet or more (two raises in the hand), the hand is
  // graded as the postflop brain grades it: against what the line represents, here the raise level's
  // range widened by the raiser's read, by its equity there. The bar is the price plus what a tight
  // player wants on top, with no commitment term, no stickiness discount and no stack cap: the money
  // already in is sunk, so the call has to beat the price and nothing else, and equity against a range
  // never falls near zero the way postflop relative strength does, so a discount would let junk call.
  // Rule 1 runs first and keeps the short priced all-in call. Amounts still come from target() and size().
  const raises = preflop ? view.bets.reduce((t, n) => t + n, 0) : 0;
  const priced = preflop && toCall > 0 && raises >= 2;
  const s = priced ? reraisedGrade(profile, view, reads, raises) : strength(profile, view, reads);
  // the share of what is still at risk, so commit stays inside [0, 1]: a seat with as much in as the
  // effective stack has nothing left to risk and reads 0, not a floored denominator's huge number
  const atRisk = Math.max(0, effectiveStack(view, me) - me.handCommitted);
  const commit = atRisk > 0 ? Math.min(toCall, atRisk) / atRisk : 0;
  // normalised by the opponents dealt in, so the shift measures the seat and does not jump back to
  // the full point once the field folds
  const seatShift = POSITION_WEIGHT * profile.position * (behind(view) / Math.max(1, view.seats.length - 1));
  // Rule 2, the range widens as the table shrinks. BASE is tuned for six seats, so a shorter table
  // drops the preflop bar by SHORT_HANDED for every seat the field is short of six, zero once six are
  // dealt in (opponents counts every seat, folded or not, so it does not creep back up mid-hand).
  const opponents = view.seats.length - 1;
  const shortHanded = SHORT_HANDED * Math.max(0, 5 - opponents) / 4;
  // From the turn on there is at most one street left to protect, so the term and the cap that guard
  // streets still to come stop applying: a turn or river call is a pot-odds decision. Measured against
  // a scripted pot-bettor, the pair are worth their cost only on the flop, with two streets to come; on
  // the turn either one alone folds hands pot odds say to call, most of them the better hand.
  const late = view.board.length >= 4;
  // Two branches, because the two streets grade different quantities. Preflop the grade is Chen, an
  // ordering, so the bar is the authored one it was tuned against. Postflop the grade is a
  // probability, so the bar is the price that probability has to beat, personality being what a
  // player adds to or takes off it. No term is negative: every knob is in [0, 1] and price, commit
  // and seatShift are non-negative by construction, so the bar needs no floor.
  // seatShift is on the postflop bar's raise side only: postflop the seat can only be counted with a
  // check available, and there price and commit are 0 and the value floor always dominates, so on the
  // bar itself the term is inert and on the floor it is what the seat is worth.
  const raw =
    priced ? price + EDGE * (1 - profile.looseness)
    : preflop ?
      BASE - BASE_LOOSENESS * profile.looseness + PRICE_WEIGHT * price * (1 - profile.stickiness) + COMMIT_WEIGHT * commit + seatShift - shortHanded
    : price * (1 - STICKY * profile.stickiness) + EDGE * (1 - profile.looseness) + (late ? 0 : COMMIT_WEIGHT * commit);
  const bar = Math.min(raw, BAR_CAP);
  // Postflop with a check available the price is 0 and the bar is inert, so the value floor is what
  // decides a bet: the hand has to be ahead of what the callers represent six times in ten, plus what
  // the players still to act are worth, so out of position a bot needs a stronger hand to bet.
  const raiseBar =
    priced ? bar + RAISE_MARGIN
    : preflop ? bar + PREFLOP_RAISE_MARGIN : Math.max(bar + RAISE_MARGIN, VALUE_FLOOR - EDGE * profile.looseness + seatShift);

  const marginal = Math.abs(s - bar) < MARGINAL || Math.abs(s - raiseBar) < MARGINAL;
  const thinkMs = Math.round(400 + 1200 * profile.pace + rng.int(300) + (marginal ? rng.int(3000 * profile.pace) : 0));
  const decision = (action: Action, whim?: Decision["whim"]): Decision => (whim ? { action, thinkMs, whim } : { action, thinkMs });

  // Play 1, the soft line (docs/bots-design.md section C, "the whim"). A raise-or-call decision within
  // MARGINAL of the raise bar, or a call-or-fold decision within MARGINAL of the bar, goes the other
  // way with probability whim: the band is where a human's answer is genuinely uncertain. Only inside
  // the band, so a clear fold never flips and no price rule outside it is weakened. Not on rule 1's
  // priced all-in call above, which stays exact.
  // profile.whim > 0 gates the rng draw itself, not only its result: at whim 0 (every study hero and
  // every hand-built test profile) a marginal decision must not even touch the rng stream, or it would
  // shift the draws every roll downstream of it depends on.
  const flipRaiseBar = profile.whim > 0 && Math.abs(s - raiseBar) < MARGINAL && rng.next() < profile.whim;
  const clearsRaiseBar = flipRaiseBar ? s < raiseBar : s >= raiseBar;
  const flipBar = profile.whim > 0 && Math.abs(s - bar) < MARGINAL && rng.next() < profile.whim;
  const clearsBar = flipBar ? s < bar : s >= bar;

  if (clearsRaiseBar && rng.next() < profile.aggression) {
    const raise = legal.bet ?? legal.raise;
    if (raise) {
      // Rule 3, a short stack's raise is a shove. The decision to raise is unchanged; only the size is:
      // at or under PUSH_BB effective, any preflop raise goes to the legal max.
      const shove = preflop && effectiveStack(view, me) <= PUSH_BB * view.bigBlind;
      const to = shove ? raise.max : size(view, target(view), raise, me);
      if (priced || !breaksStackCap(view, me, s, to)) return decision({ type: legal.bet ? "bet" : "raise", to }, flipRaiseBar ? "flip" : undefined);
    }
  }

  if (toCall === 0 && legal.bet && s < raiseBar && canBluff(view) && rng.next() < profile.bluff * bluffScaleOf(profile, view, reads)) {
    const to = size(view, bluffTarget(view, me), legal.bet);
    if (!breaksStackCap(view, me, s, to)) return decision({ type: "bet", to });
  }

  // Play 2, the bluff-raise. Facing a bet postflop, at most two live opponents, none all in (the same
  // gate as the checked-to bluff above, canBluff), still below the bar after play 1's chance: with
  // probability whim * bluff * bluffScaleOf(...) the bot raises instead of folding, sized the way any
  // raise facing a bet is, and refused by breaksStackCap exactly like any other bot raise. Never
  // preflop: a three-bet with junk there is play 3's cousin, and preflop already has the aggression
  // coin flip.
  if (
    !preflop &&
    toCall > 0 &&
    !clearsBar &&
    canBluff(view) &&
    legal.raise &&
    profile.whim > 0 &&
    rng.next() < profile.whim * profile.bluff * bluffScaleOf(profile, view, reads)
  ) {
    const to = size(view, target(view), legal.raise, me);
    if (!breaksStackCap(view, me, s, to)) return decision({ type: "raise", to }, "bluffRaise");
  }

  // Play 3, the whim open. Preflop, unopened, still below the bar after play 1's chance but by less
  // than 2 * MARGINAL, a raise legal and effective stack at least DEEP_STACK_BB (below that a raise is
  // a short stack's shove, not a quirk): with probability whim * looseness the bot opens anyway, sized
  // as any open. Not from the blinds when a limp is free (a check available there costs nothing, so
  // raising over it is not opening a pot); the play is a raise.
  if (
    preflop &&
    !clearsBar &&
    bar - s < 2 * MARGINAL &&
    view.currentBet <= view.bigBlind &&
    !legal.check &&
    legal.raise &&
    effectiveStack(view, me) >= DEEP_STACK_BB * view.bigBlind &&
    profile.whim > 0 &&
    rng.next() < profile.whim * profile.looseness
  ) {
    const to = size(view, target(view), legal.raise, me);
    if (!breaksStackCap(view, me, s, to)) return decision({ type: "raise", to }, "whimOpen");
  }

  if (!clearsBar) return decision(legal.check ? { type: "check" } : { type: "fold" }, flipBar ? "flip" : undefined);
  if (legal.check) return decision({ type: "check" });
  if (legal.call && (late || priced || price <= CAP_FREE_PRICE || !breaksStackCap(view, me, s, legal.call.to))) {
    return decision({ type: "call" }, flipBar ? "flip" : undefined);
  }
  return decision({ type: "fold" });
}

/**
 * Rule 4's grade: the hand's equity against the range the current bet represents, the raise level's
 * width widened by the loosest read among the seats standing at that bet (the raiser, or a caller of
 * it). Heads up against that one range even when another seat is still live behind an earlier bet: a
 * re-raised pot is rarely multiway, and the bar facing a cold re-raise is already high.
 */
function reraisedGrade(profile: Profile, view: PlayerView, reads: Reads, raises: number): number {
  // never empty: facing a call, the seat that set the current bet is still in at it
  const atBet = view.seats.filter((s) => s.index !== view.seat && s.status !== "folded" && s.streetCommitted === view.currentBet);
  const read = Math.max(...atBet.map((s) => vpipOf(reads, s.playerId)));
  return rangeEquity(view.holeCards[0] as Card, view.holeCards[1] as Card, reraiseWidth(raises, read, profile.attentiveness));
}

/**
 * Rule 1's gate: the call is for the whole of what is left (`toCall >= me.stack`), or every opponent
 * still in the hand is already all in, so there is nobody left who could raise behind the call. Either
 * way, calling or folding is the whole decision; a raise is never in question.
 */
function callCloses(view: PlayerView, me: PublicSeat, toCall: number): boolean {
  if (toCall >= me.stack) return true;
  return view.seats.every((s) => s.index === view.seat || s.status === "folded" || s.status === "allIn");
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
 * ahead of everyone still in: for each live opponent, the share of what that seat's line represents
 * that the hand beats on this board, multiplied together, because every one of them has to be beaten.
 * The width per opponent is `widthOf(bets, vpip read, attentiveness)`: how many bets and raises that
 * seat has made this hand, scaled by how loose this bot reads it. A bot with attentiveness 0, and a
 * seat nobody has a read on, use the bet count alone. On the flop and the turn a hand under a
 * straight adds what it can still draw to, `r + (1 - r) * equity`: behind now, it gets there by the
 * river that often. The two compose as probabilities rather than being maxed, because "ahead" and
 * "improves from behind" are disjoint.
 */
export function strength(profile: Profile, view: PlayerView, reads: Reads = {}): number {
  const board = view.board.length;
  if (board === 0) return preflopGrade(view.holeCards);

  const hole = view.holeCards;
  const mine = evaluateFast([hole[0] as Card, hole[1] as Card, ...view.board]);
  const table = boardTable(view.board);
  const live = view.seats.filter((s) => s.index !== view.seat && s.status !== "folded");
  // an empty product is 1, which would read as the nuts; nobody left to beat is not a spot the
  // reducer puts a bot in, and one random hand is the honest reading of it if it ever does
  let ahead = live.length === 0 ? relative(mine, table, 1, hole) : 1;
  for (const s of live) {
    ahead *= relative(mine, table, widthOf(view.bets[s.index] as number, vpipOf(reads, s.playerId), profile.attentiveness), hole);
  }
  if ((board !== 3 && board !== 4) || mine >> 20 >= STRAIGHT) return ahead;
  return ahead + (1 - ahead) * equity(outs(hole, view.board), board);
}

/**
 * Preflop: Bill Chen's score over twenty, floored at zero, plus a fraction of a Chen point so two
 * hands on the same integer are still ordered. Nothing on the board yet, so there is no range to be
 * relative to; the ordering is the range, and `orderKey` is that ordering, the one the widths cut.
 */
function preflopGrade(hole: readonly Card[]): number {
  return Math.max(0, orderKey(hole[0] as Card, hole[1] as Card) / 20);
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
 * The stack cap, on every street and on the bot's own bets as well as its calls, a turn or river call
 * excepted (at most one street is left to protect, so `decide` never asks): a deep bot may not
 * cross 40% of the effective stack unless the hand wants the money in. It gates the crossing, not
 * staying: a bot already past the cap is not folded by it. Its two exemptions are a quantile of the
 * grade and a price, neither of which the bar's shape touches, so the bar's rescale left them alone.
 */
function breaksStackCap(view: PlayerView, me: PublicSeat, s: number, to: number): boolean {
  if (s >= (view.board.length === 0 ? CAP_EXEMPT_PREFLOP : CAP_EXEMPT_POSTFLOP)) return false;
  const startingStack = effectiveStack(view, me);
  if (startingStack < DEEP_STACK_BB * view.bigBlind) return false;
  const cap = STACK_CAP * startingStack;
  if (me.handCommitted >= cap) return false;
  return me.handCommitted + (to - me.streetCommitted) > cap;
}
