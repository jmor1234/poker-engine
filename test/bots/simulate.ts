import { decide } from "../../src/bots/decide.ts";
import { evaluateFast } from "../../src/bots/evaluate-fast.ts";
import { boardTable, relative } from "../../src/bots/range.ts";
import { afterHand, COLD, inMood, type Mood } from "../../src/bots/mood.ts";
import type { Profile } from "../../src/bots/profile.ts";
import { observe, type Reads } from "../../src/bots/reads.ts";
import { apply, startHand } from "../../src/reducer.ts";
import { seededRng } from "../../src/rng.ts";
import type { Action, HandState, PlayerView } from "../../src/types.ts";
import { playerView } from "../../src/view.ts";

/**
 * A seat that plays a fixed pattern instead of thinking. The oracle for adaptation: a hero who is a
 * pattern and nothing else, so what the attentive room takes off him over the unread room is exactly
 * what its reads bought. The scripts are in `test/bots/patterns.ts`.
 */
export type Script = (view: PlayerView) => Action;

/** The sixth seat, standing in for the hero so the table is full. Middle of the road on every knob. */
export const GUEST: Profile = {
  id: "sim-guest",
  looseness: 0.5,
  aggression: 0.5,
  bluff: 0.1,
  stickiness: 0.5,
  pace: 0.3,
  position: 0.5,
  tilt: 0.5,
  attentiveness: 0,
  whim: 0,
};

/** A pot this big, in big blinds, is a big pot. */
export const BIG_POT_BB = 50;

/** One seat's numbers over the hands it played hot, or the hands it played cold. */
export interface MoodStats {
  hands: number;
  /** Fractions of those hands. 0 when the seat never played that way. */
  vpip: number;
  pfr: number;
  /** Mean over the decisions taken in those hands. */
  thinkMs: number;
}

export interface SeatStats {
  id: string;
  hands: number;
  /** Fractions of hands dealt. */
  vpip: number;
  pfr: number;
  preflopAllIn: number;
  /** Fraction of hands where the seat put its last chip in on the flop, the turn or the river. */
  postflopAllIn: number;
  showdown: number;
  /** Fraction of hands played on tilt. */
  tilted: number;
  /** Mean cents won per hand: the handComplete stack less the stack the hand started with. */
  net: number;
  /** Fraction of hands where the seat, on its turn, faced a preflop bet above the big blind. */
  facedRaise: number;
  /** Mean thinkMs over every decision the seat took. */
  thinkMs: number;
  /** How many times the seat was refilled to the buy-in after busting. Always zero on reset stacks. */
  refills: number;
  /** Pressure counts by street: bets or raises this seat made, folds they bought, and what those folds
   * say. See `StreetStats`. */
  streets: Record<PressureStreet, StreetStats>;
  /** The same seat split by mood. Only meaningful when the profile tilts. */
  hot: MoodStats;
  cold: MoodStats;
}

/** The three streets a made hand can be pressured on. Preflop has no board to grade a fold against. */
export type PressureStreet = "flop" | "turn" | "river";

/** One seat's pressure numbers on one street. Every field is a raw count, not a rate; divide at the call site. */
export interface StreetStats {
  /** Bets or raises this seat made on this street. */
  bets: number;
  /** Of those, the ones where every other live seat folded and the seat took the pot without a call. */
  uncalled: number;
  /** Folds by other seats to this seat's uncalled bets on this street where the folder's seven cards
   * evaluated higher than the bettor's; a fold to a bet counts once per folder. */
  foldedBetter: number;
  /** Folds by other seats to this seat's bets on this street, counted once per folder, on every bet
   * and not only the uncalled ones. */
  folds: number;
  /** Of those folds, the ones where the folder's hand beat at least a third of every hand on that
   * board: the call pot odds alone would make against a pot-sized bet from a player who could hold
   * anything. */
  foldsAhead: number;
  /** Of those folds, the ones where the call would have cost at least 80% of the folder's own
   * remaining stack at the moment of the fold: not the effective stack `decide` bounds by the largest
   * opponent, but this seat's own chips behind, the plainest reading of "what was left of theirs". */
  foldsForRest: number;
}

/** What the table did, beside what the seats did. */
export interface TableStats {
  hands: number;
  bigBlind: number;
  /** Mean pot at handComplete, in cents: the awarded pots summed. */
  meanPot: number;
  /** Fraction of hands reaching showdown. */
  showdown: number;
  /** Fraction of hands whose pot reached BIG_POT_BB. */
  bigPot: number;
  /** Every seat's stack after the last hand, in seat order. The chips the run leaves on the table. */
  finalStacks: number[];
}

/**
 * Play `hands` seeded hands with `decide` driving every seat. Two rng streams: one deals, one
 * decides, so a change to how often the bots act does not reshuffle the cards they are dealt. The
 * tuning tool: read the absolute numbers, assert only the orderings.
 *
 * `carry = false` resets every stack to `stack` before each hand, which describes the profiles and
 * not who ran good. `carry = true` plays the game: a seat keeps what it ended the last hand with and
 * a seat at zero re-buys the maximum, the way `advance` in `src/table.ts` refills a busted bot. Every
 * seat re-buys here, the hero's seat included, so a carrying run measures win rate with unlimited
 * re-buys; how a real bankroll survives is `scripts/climb-study.ts`'s job.
 */
export function simulate(profiles: readonly Profile[], hands: number, seed: number, stack = 15_000, carry = false): SeatStats[] {
  return simulateTable(profiles, hands, seed, stack, carry).rows;
}

/** Counter arrays are dense and index-safe here; these two say so once instead of at every use. */
const at = (a: readonly number[], i: number): number => a[i] as number;
const add = (a: number[], i: number, x = 1) => {
  a[i] = at(a, i) + x;
};

/** One seat's slice of a street's counter arrays, as the row-shaped `StreetStats` a caller reads. */
function streetRow(counts: ReturnType<typeof emptyStreetCounts>, i: number): StreetStats {
  return {
    bets: at(counts.bets, i),
    uncalled: at(counts.uncalled, i),
    foldedBetter: at(counts.foldedBetter, i),
    folds: at(counts.folds, i),
    foldsAhead: at(counts.foldsAhead, i),
    foldsForRest: at(counts.foldsForRest, i),
  };
}

const PRESSURE_STREETS: readonly PressureStreet[] = ["flop", "turn", "river"];

/** The share of a folder's own remaining stack a call has to reach for `foldsForRest` to count it. */
const REST_SHARE = 0.8;

function emptyStreetCounts(n: number): { bets: number[]; uncalled: number[]; foldedBetter: number[]; folds: number[]; foldsAhead: number[]; foldsForRest: number[] } {
  return {
    bets: new Array<number>(n).fill(0),
    uncalled: new Array<number>(n).fill(0),
    foldedBetter: new Array<number>(n).fill(0),
    folds: new Array<number>(n).fill(0),
    foldsAhead: new Array<number>(n).fill(0),
    foldsForRest: new Array<number>(n).fill(0),
  };
}

/**
 * One window per street a hand reached (flop, turn, river): the event range that street's action sits
 * in, and each seat's stack carried into it, replayed from the hand's own start so it is never a
 * restatement of `commit`'s effective-stack bound.
 */
function streetWindows(state: HandState): { street: PressureStreet; from: number; to: number; stack: number[] }[] {
  const start = state.events[0];
  if (start?.type !== "handStarted") return [];
  const stack = start.setup.seats.map((s) => s.stack);
  const marks: { street: PressureStreet; at: number; stack: number[] }[] = [];
  state.events.forEach((e, i) => {
    if (e.type === "streetDealt" && (e.street === "flop" || e.street === "turn" || e.street === "river")) {
      marks.push({ street: e.street, at: i + 1, stack: [...stack] });
    }
    if (e.type === "blindPosted" || e.type === "action") stack[e.seat] = (stack[e.seat] as number) - e.amount;
  });
  return marks.map((m, i) => ({
    street: m.street,
    from: m.at,
    to: i + 1 < marks.length ? (marks[i + 1] as { at: number }).at - 1 : state.events.length,
    stack: m.stack,
  }));
}

/**
 * The pressure counts for one finished hand, by seat and by street: bets or raises made on that
 * street, the ones among them that won the pot with no later call or raise from another seat, the
 * folds by a seat whose seven cards beat the bettor's, every fold to a bet and whether pot odds alone
 * would have called it, and folds where the call would have cost most of the folder's own stack. This
 * is `riverCounts` generalised off the river alone: the river window's numbers are unchanged.
 */
function streetCounts(state: HandState): Record<PressureStreet, ReturnType<typeof emptyStreetCounts>> {
  const n = state.seats.length;
  const result = {
    flop: emptyStreetCounts(n),
    turn: emptyStreetCounts(n),
    river: emptyStreetCounts(n),
  };
  const board = state.board;

  for (const { street, from, to, stack } of streetWindows(state)) {
    const counts = result[street];
    const segment = state.events.slice(from, to);
    // what each seat has put in this street so far, reset at the street's own start like the reducer does
    const streetCommitted = new Array<number>(n).fill(0);

    segment.forEach((e, i) => {
      if (e.type === "action" && (e.action.type === "bet" || e.action.type === "raise")) {
        const bettor = e.seat;
        add(counts.bets, bettor);
        const toCallBase = e.action.to;
        const later = segment.slice(i + 1);
        // every fold to this bet: whether pot odds alone would have called it, and whether the call
        // would have cost most of what the folder had left
        for (const f of later) {
          if (f.type !== "action" || f.seat === bettor) continue;
          if (f.action.type === "call" || f.action.type === "raise") break;
          if (f.action.type !== "fold") continue;
          add(counts.folds, bettor);
          const hole = state.seats[f.seat]?.holeCards ?? [];
          const ahead = relative(evaluateFast([...hole, ...board]), boardTable(board), 1, hole);
          if (ahead >= 1 / 3) add(counts.foldsAhead, bettor);
          const committed = streetCommitted[f.seat] ?? 0;
          const toCall = Math.max(0, toCallBase - committed);
          const folderStack = Math.max(0, (stack[f.seat] as number) - committed);
          const callCost = Math.min(toCall, folderStack);
          if (folderStack > 0 && callCost >= REST_SHARE * folderStack) add(counts.foldsForRest, bettor);
        }
        const contested = later.some((f) => f.type === "action" && f.seat !== bettor && (f.action.type === "call" || f.action.type === "raise"));
        const wonUncalled = !contested && later.some((f) => f.type === "potAwarded" && f.seat === bettor);
        if (wonUncalled) {
          add(counts.uncalled, bettor);
          const bettorCards = [...(state.seats[bettor]?.holeCards ?? []), ...board];
          for (const f of later) {
            if (f.type !== "action" || f.action.type !== "fold" || f.seat === bettor) continue;
            const folderCards = [...(state.seats[f.seat]?.holeCards ?? []), ...board];
            if (evaluateFast(folderCards) > evaluateFast(bettorCards)) add(counts.foldedBetter, bettor);
          }
        }
      }
      if (e.type === "action") streetCommitted[e.seat] = (streetCommitted[e.seat] ?? 0) + e.amount;
    });
  }

  return result;
}

/** One real `decide` call, handed to `onDecision` before its action is applied. Scripted seats never call `decide`,
 * so they never produce one of these. */
export interface DecisionEvent {
  hand: number;
  seat: number;
  profile: Profile;
  view: PlayerView;
  reads: Reads;
  action: Action;
  thinkMs: number;
  /** Set when a whim play fired on this decision; see `Decision["whim"]` in decide.ts. */
  whim?: "flip" | "bluffRaise" | "whimOpen";
  /** The seat's mood entering this hand: cold, on tilt, or in a gear (positive loose, negative tight). */
  mood: Mood;
}

/**
 * `simulate` plus the table-level numbers, which need the same run to produce.
 *
 * `scripted` replaces a seat's brain with a script, by seat index: that seat's action comes from the
 * script and its think time is 0. Everything else about it is a seat like any other. It posts blinds,
 * is observed by `observe` and read by everyone, re-buys on a carrying run and appears in the stats,
 * so it still needs a `Profile` entry for its id.
 *
 * `onDecision`, when given, is called with every real `decide` call this run makes, before its action
 * is applied to the hand: a hook for a caller that wants to look at the decision itself (grade it
 * again, call `decide` a second time against it) without re-driving the hand loop. It never affects
 * the hand played; the run proceeds on the same `d` it would without a hook.
 */
export function simulateTable(
  profiles: readonly Profile[],
  hands: number,
  seed: number,
  stack = 15_000,
  carry = false,
  scripted?: ReadonlyMap<number, Script>,
  onDecision?: (event: DecisionEvent) => void,
): { rows: SeatStats[]; table: TableStats } {
  const deal = seededRng(seed);
  const brain = seededRng(seed + 0x9e3779b9);
  const n = profiles.length;
  const bigBlind = 100;
  const zeros = () => new Array<number>(n).fill(0);
  // hot counters are a subset of the totals; cold is the difference
  const count = {
    vpip: zeros(),
    pfr: zeros(),
    allIn: zeros(),
    postflopAllIn: zeros(),
    showdown: zeros(),
    tilted: zeros(),
    faced: zeros(),
    net: zeros(),
    refills: zeros(),
  };
  const streetCount: Record<PressureStreet, ReturnType<typeof emptyStreetCounts>> = {
    flop: emptyStreetCounts(n),
    turn: emptyStreetCounts(n),
    river: emptyStreetCounts(n),
  };
  const think = { total: zeros(), decisions: zeros(), hotTotal: zeros(), hotDecisions: zeros() };
  const hotCount = { vpip: zeros(), pfr: zeros() };
  let potTotal = 0;
  let showdownHands = 0;
  let bigPots = 0;
  let moods: Mood[] = new Array<Mood>(n).fill(COLD);
  let reads: Reads = {};
  let stacks = profiles.map(() => stack);

  for (let h = 0; h < hands; h++) {
    if (!carry) stacks = stacks.map(() => stack);
    // the refill runs on both paths; on reset stacks nothing is ever at zero when it does
    const dealt = stacks.map((s, i) => {
      if (s > 0) return s;
      add(count.refills, i);
      return stack;
    });
    const hot = profiles.map((p, i) => inMood(p, moods[i] ?? COLD));
    const voluntary = new Array(n).fill(false);
    const raised = new Array(n).fill(false);
    const allIn = new Array(n).fill(false);
    const postflopAllIn = new Array(n).fill(false);
    const faced = new Array(n).fill(false);
    const thought = zeros();
    const decisions = zeros();
    let s = startHand(
      { smallBlind: 50, bigBlind, button: h % n, seats: profiles.map((p, i) => ({ playerId: p.id, stack: dealt[i] as number })) },
      deal,
    );

    while (s.street !== "complete") {
      const preflop = s.street === "preflop";
      const seat = s.toAct;
      if (preflop && s.currentBet > bigBlind) faced[seat] = true;
      const view = playerView(s, seat);
      const script = scripted?.get(seat);
      const d = script ? { action: script(view), thinkMs: 0 } : decide(hot[seat] as Profile, view, brain, reads);
      if (!script) {
        const whim = "whim" in d ? d.whim : undefined;
        onDecision?.({
          hand: h,
          seat,
          profile: hot[seat] as Profile,
          view,
          reads,
          action: d.action,
          thinkMs: d.thinkMs,
          mood: (moods[seat] as Mood | undefined) ?? COLD,
          ...(whim ? { whim } : {}),
        });
      }
      thought[seat] = (thought[seat] as number) + d.thinkMs;
      decisions[seat] = (decisions[seat] as number) + 1;
      if (preflop && d.action.type !== "fold" && d.action.type !== "check") {
        voluntary[seat] = true;
        if (d.action.type !== "call") raised[seat] = true;
      }
      s = apply(s, d.action, d.thinkMs);
      if (s.seats[seat]?.status === "allIn") {
        if (preflop) allIn[seat] = true;
        else postflopAllIn[seat] = true;
      }
    }

    moods = afterHand(profiles, moods, s, brain);
    reads = observe(reads, s);

    const shown = s.events.flatMap((e) => (e.type === "showdown" ? e.hands.map((x) => x.seat) : []));
    const pot = s.events.reduce((t, e) => (e.type === "potAwarded" ? t + e.amount : t), 0);
    potTotal += pot;
    if (shown.length > 0) showdownHands++;
    if (pot >= BIG_POT_BB * bigBlind) bigPots++;

    const streets = streetCounts(s);

    for (let i = 0; i < n; i++) {
      for (const street of PRESSURE_STREETS) {
        const from = streets[street];
        const into = streetCount[street];
        add(into.bets, i, at(from.bets, i));
        add(into.uncalled, i, at(from.uncalled, i));
        add(into.foldedBetter, i, at(from.foldedBetter, i));
        add(into.folds, i, at(from.folds, i));
        add(into.foldsAhead, i, at(from.foldsAhead, i));
        add(into.foldsForRest, i, at(from.foldsForRest, i));
      }
      // inMood hands back the profile itself when the mood is cold, so this is "played this hand hot"
      const wasHot = hot[i] !== profiles[i];
      if (voluntary[i]) {
        add(count.vpip, i);
        if (wasHot) add(hotCount.vpip, i);
      }
      if (raised[i]) {
        add(count.pfr, i);
        if (wasHot) add(hotCount.pfr, i);
      }
      if (allIn[i]) add(count.allIn, i);
      if (postflopAllIn[i]) add(count.postflopAllIn, i);
      if (shown.includes(i)) add(count.showdown, i);
      if (faced[i]) add(count.faced, i);
      if (wasHot) add(count.tilted, i);
      add(count.net, i, (s.seats[i]?.stack ?? 0) - (dealt[i] as number));
      add(think.total, i, at(thought, i));
      add(think.decisions, i, at(decisions, i));
      if (wasHot) {
        add(think.hotTotal, i, at(thought, i));
        add(think.hotDecisions, i, at(decisions, i));
      }
    }

    stacks = s.seats.map((seat) => seat.stack);
  }

  const over = (x: number, by: number) => (by > 0 ? x / by : 0);
  const rows = profiles.map((p, i) => {
    const hotHands = at(count.tilted, i);
    const coldHands = hands - hotHands;
    return {
      id: p.id,
      hands,
      vpip: at(count.vpip, i) / hands,
      pfr: at(count.pfr, i) / hands,
      preflopAllIn: at(count.allIn, i) / hands,
      postflopAllIn: at(count.postflopAllIn, i) / hands,
      showdown: at(count.showdown, i) / hands,
      tilted: hotHands / hands,
      net: at(count.net, i) / hands,
      facedRaise: at(count.faced, i) / hands,
      thinkMs: over(at(think.total, i), at(think.decisions, i)),
      refills: at(count.refills, i),
      streets: {
        flop: streetRow(streetCount.flop, i),
        turn: streetRow(streetCount.turn, i),
        river: streetRow(streetCount.river, i),
      },
      hot: {
        hands: hotHands,
        vpip: over(at(hotCount.vpip, i), hotHands),
        pfr: over(at(hotCount.pfr, i), hotHands),
        thinkMs: over(at(think.hotTotal, i), at(think.hotDecisions, i)),
      },
      cold: {
        hands: coldHands,
        vpip: over(at(count.vpip, i) - at(hotCount.vpip, i), coldHands),
        pfr: over(at(count.pfr, i) - at(hotCount.pfr, i), coldHands),
        thinkMs: over(at(think.total, i) - at(think.hotTotal, i), at(think.decisions, i) - at(think.hotDecisions, i)),
      },
    };
  });

  return {
    rows,
    table: {
      hands,
      bigBlind,
      meanPot: potTotal / hands,
      showdown: showdownHands / hands,
      bigPot: bigPots / hands,
      finalStacks: [...stacks],
    },
  };
}
