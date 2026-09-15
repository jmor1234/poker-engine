import { decide } from "../../src/bots/decide.ts";
import { evaluateFast } from "../../src/bots/evaluate-fast.ts";
import { boardTable, relative } from "../../src/bots/range.ts";
import { afterHand, inMood, type Mood } from "../../src/bots/mood.ts";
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
  /** Bets or raises this seat made on the river. */
  riverBets: number;
  /** Of those, the ones where every other live seat folded and the seat took the pot without a call. */
  riverUncalled: number;
  /** Folds by other seats to this seat's river bet where the folder's seven cards evaluated higher
   * than the bettor's; a fold to a bet counts once per folder. */
  riverFoldedBetter: number;
  /** Folds by other seats to this seat's river bets, counted once per folder, on every bet and not only the uncalled ones. */
  riverFolds: number;
  /** Of those folds, the ones where the folder's hand beat at least a third of every hand on that board: the call
   * pot odds alone would make against a pot-sized bet from a player who could hold anything. */
  riverFoldsAhead: number;
  /** The same seat split by mood. Only meaningful when the profile tilts. */
  hot: MoodStats;
  cold: MoodStats;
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

/**
 * The river counts for one finished hand, by seat: bets or raises made on the river, the ones among
 * them that won the pot with no later call or raise from another seat, and, of those, the folds by a
 * seat whose seven cards beat the bettor's on the river board.
 */
function riverCounts(state: HandState): { riverBets: number[]; riverUncalled: number[]; riverFoldedBetter: number[]; riverFolds: number[]; riverFoldsAhead: number[] } {
  const n = state.seats.length;
  const riverBets = new Array<number>(n).fill(0);
  const riverUncalled = new Array<number>(n).fill(0);
  const riverFoldedBetter = new Array<number>(n).fill(0);
  const riverFolds = new Array<number>(n).fill(0);
  const riverFoldsAhead = new Array<number>(n).fill(0);

  const dealt = state.events.findIndex((e) => e.type === "streetDealt" && e.street === "river");
  if (dealt < 0) return { riverBets, riverUncalled, riverFoldedBetter, riverFolds, riverFoldsAhead };
  const after = state.events.slice(dealt + 1);
  const board = state.board;

  after.forEach((e, i) => {
    if (e.type !== "action" || (e.action.type !== "bet" && e.action.type !== "raise")) return;
    const bettor = e.seat;
    add(riverBets, bettor);
    const later = after.slice(i + 1);
    // every fold to this bet, and whether pot odds alone would have called it (a pot-sized bet needs a third)
    for (const f of later) {
      if (f.type !== "action" || f.seat === bettor) continue;
      if (f.action.type === "call" || f.action.type === "raise") break;
      if (f.action.type !== "fold") continue;
      add(riverFolds, bettor);
      const hole = state.seats[f.seat]?.holeCards ?? [];
      const ahead = relative(evaluateFast([...hole, ...board]), boardTable(board), 1, hole);
      if (ahead >= 1 / 3) add(riverFoldsAhead, bettor);
    }
    const contested = later.some((f) => f.type === "action" && f.seat !== bettor && (f.action.type === "call" || f.action.type === "raise"));
    const wonUncalled = !contested && later.some((f) => f.type === "potAwarded" && f.seat === bettor);
    if (!wonUncalled) return;
    add(riverUncalled, bettor);
    const bettorCards = [...(state.seats[bettor]?.holeCards ?? []), ...board];
    for (const f of later) {
      if (f.type !== "action" || f.action.type !== "fold" || f.seat === bettor) continue;
      const folderCards = [...(state.seats[f.seat]?.holeCards ?? []), ...board];
      if (evaluateFast(folderCards) > evaluateFast(bettorCards)) add(riverFoldedBetter, bettor);
    }
  });

  return { riverBets, riverUncalled, riverFoldedBetter, riverFolds, riverFoldsAhead };
}

/**
 * `simulate` plus the table-level numbers, which need the same run to produce.
 *
 * `scripted` replaces a seat's brain with a script, by seat index: that seat's action comes from the
 * script and its think time is 0. Everything else about it is a seat like any other. It posts blinds,
 * is observed by `observe` and read by everyone, re-buys on a carrying run and appears in the stats,
 * so it still needs a `Profile` entry for its id.
 */
export function simulateTable(
  profiles: readonly Profile[],
  hands: number,
  seed: number,
  stack = 15_000,
  carry = false,
  scripted?: ReadonlyMap<number, Script>,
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
    riverBets: zeros(),
    riverUncalled: zeros(),
    riverFoldedBetter: zeros(),
    riverFolds: zeros(),
    riverFoldsAhead: zeros(),
  };
  const think = { total: zeros(), decisions: zeros(), hotTotal: zeros(), hotDecisions: zeros() };
  const hotCount = { vpip: zeros(), pfr: zeros() };
  let potTotal = 0;
  let showdownHands = 0;
  let bigPots = 0;
  let moods: Mood[] = new Array<Mood>(n).fill(0);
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
    const hot = profiles.map((p, i) => inMood(p, moods[i] ?? 0));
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

    moods = afterHand(profiles, moods, s);
    reads = observe(reads, s);

    const shown = s.events.flatMap((e) => (e.type === "showdown" ? e.hands.map((x) => x.seat) : []));
    const pot = s.events.reduce((t, e) => (e.type === "potAwarded" ? t + e.amount : t), 0);
    potTotal += pot;
    if (shown.length > 0) showdownHands++;
    if (pot >= BIG_POT_BB * bigBlind) bigPots++;

    const river = riverCounts(s);

    for (let i = 0; i < n; i++) {
      add(count.riverBets, i, at(river.riverBets, i));
      add(count.riverUncalled, i, at(river.riverUncalled, i));
      add(count.riverFoldedBetter, i, at(river.riverFoldedBetter, i));
      add(count.riverFolds, i, at(river.riverFolds, i));
      add(count.riverFoldsAhead, i, at(river.riverFoldsAhead, i));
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
      riverBets: at(count.riverBets, i),
      riverUncalled: at(count.riverUncalled, i),
      riverFoldedBetter: at(count.riverFoldedBetter, i),
      riverFolds: at(count.riverFolds, i),
      riverFoldsAhead: at(count.riverFoldsAhead, i),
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
