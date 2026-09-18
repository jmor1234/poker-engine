// How much of a bot's decision is the roll of the dice, and how much of what it bets is a hand it does
// not have. A STATION hero sits seat 0 (checks when it can, calls otherwise, never folds, never bets,
// never raises) so the room's bots always see a caller and their decisions stay plentiful; nobody folds
// them out of a hand early. Every other seat is the rung's own cast, drawn per seed the way the other
// studies draw it. Stacks carry and a busted seat re-buys the maximum, the hero's seat included.
//
// For every real `decide` call the room's bots make, `decide` is called a second time on the identical
// profile, view and reads, with an independent rng stream seeded from the hand index and the seat (so
// the same hand and seat always probe with the same stream, and the probe never touches the hand
// actually played). The share of decisions where the two calls disagree, on action type or on amount,
// is decision entropy: how much of what a bot does here turns on the dice rather than the hand.
//
// Bluff rate and bluff-raise rate compare the decision's own graded strength (`strength`, exported by
// decide.ts and already the same call `decide` makes internally) against `VALUE_FLOOR`, decide.ts's
// private constant for what a checked-to bet wants to beat. `VALUE_FLOOR` is not exported and decide.ts
// is out of scope to edit, so its value (0.6, decide.ts:35) is duplicated here as `BLUFF_BAR`; if it is
// retuned there, this file drifts until someone updates it by hand. Postflop this is a fair stand-in:
// `strength` there is a probability and `VALUE_FLOOR` is the anchor of decide.ts's own postflop bet and
// raise bars (raiseBar = max(bar + RAISE_MARGIN, VALUE_FLOOR - EDGE*looseness + seatShift)), so "under
// the flat 0.6" tracks "under decide's own bar" closely, missing only the looseness/seatShift terms.
//
// Whim opens and marginal flips (measure 2's third leg and measure 4) used to be unreportable here: the
// call/fold bar and the preflop raise bar are private, multi-term formulas in decide.ts, not constants
// this script could duplicate without drifting. The whim plays close that gap from the other side:
// `Decision.whim` tags a fired play ("flip" for play 1, "bluffRaise" for play 2, "whimOpen" for play 3)
// on the decision decide.ts already returns, so this script reads the tag instead of reconstructing the
// bar. `bluff-raise rate (tagged)` and `whim-open rate` below are exact; `bluff rate` and the untagged
// `bluff-raise rate` stay the BLUFF_BAR approximation they always were, kept for continuity with the
// baseline this script measured before the whim.
//
//   node --experimental-strip-types scripts/variance-study.ts [hands] [seeds] [rung ...]
import { type Mood } from "../src/bots/mood.ts";
import { seatedAt } from "../src/bots/cast.ts";
import { decide, strength } from "../src/bots/decide.ts";
import { LADDER } from "../src/ladder.ts";
import { hashOf, seededRng, type Rng } from "../src/rng.ts";
import { PATTERN_PROFILE, STATION } from "../test/bots/patterns.ts";
import { type DecisionEvent, type PressureStreet, simulateTable } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 5_000);
const seeds = Number(process.argv[3] ?? 3);
const rungs = process.argv.slice(4).length > 0 ? process.argv.slice(4) : LADDER.map((t) => t.id);
if (!positive(hands) || !positive(seeds)) {
  console.error("node --experimental-strip-types scripts/variance-study.ts [hands] [seeds] [rung ...]");
  process.exit(1);
}

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

/** decide.ts's VALUE_FLOOR (decide.ts:35), duplicated: not exported, and decide.ts is out of scope to edit. */
const BLUFF_BAR = 0.6;

const STREETS: readonly PressureStreet[] = ["flop", "turn", "river"];
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const share = (num: number, den: number) => (den > 0 ? num / den : 0);

interface StreetFolds {
  uncalled: number;
  foldedBetter: number;
}

/** cold: no tilt, no gear. looseGear/tightGear: mood.gear's sign. tilt wins over a running gear, as inMood does. */
type MoodState = "cold" | "tilt" | "looseGear" | "tightGear";
const MOOD_STATES: readonly MoodState[] = ["cold", "tilt", "looseGear", "tightGear"];

function stateOf(mood: Mood): MoodState {
  if (mood.tilt > 0) return "tilt";
  if (mood.gear > 0) return "looseGear";
  if (mood.gear < 0) return "tightGear";
  return "cold";
}

interface StateCount {
  hands: number;
  voluntary: number;
}

function emptyStateCount(): StateCount {
  return { hands: 0, voluntary: 0 };
}

interface Accum {
  id: string;
  decisions: number;
  preflopDecisions: number;
  postflopDecisions: number;
  differs: number;
  preflopDiffers: number;
  postflopDiffers: number;
  /** Postflop bets and raises. */
  postflopActs: number;
  bluffActs: number;
  /** Postflop raises alone, a subset of postflopActs. */
  postflopRaises: number;
  bluffRaises: number;
  /** decide.ts's own tags on the decisions this profile made: play 1, 2 and 3 firing. */
  flips: number;
  taggedBluffRaises: number;
  whimOpens: number;
  /** Hands played in each mood state, and of those, hands voluntarily entered (VPIP by state). */
  states: Record<MoodState, StateCount>;
  streets: Record<PressureStreet, StreetFolds>;
}

function emptyAccum(id: string): Accum {
  return {
    id,
    decisions: 0,
    preflopDecisions: 0,
    postflopDecisions: 0,
    differs: 0,
    preflopDiffers: 0,
    postflopDiffers: 0,
    postflopActs: 0,
    bluffActs: 0,
    postflopRaises: 0,
    bluffRaises: 0,
    flips: 0,
    taggedBluffRaises: 0,
    whimOpens: 0,
    states: { cold: emptyStateCount(), tilt: emptyStateCount(), looseGear: emptyStateCount(), tightGear: emptyStateCount() },
    streets: { flop: { uncalled: 0, foldedBetter: 0 }, turn: { uncalled: 0, foldedBetter: 0 }, river: { uncalled: 0, foldedBetter: 0 } },
  };
}

function add(into: Accum, from: Accum): void {
  into.decisions += from.decisions;
  into.preflopDecisions += from.preflopDecisions;
  into.postflopDecisions += from.postflopDecisions;
  into.differs += from.differs;
  into.preflopDiffers += from.preflopDiffers;
  into.postflopDiffers += from.postflopDiffers;
  into.postflopActs += from.postflopActs;
  into.bluffActs += from.bluffActs;
  into.postflopRaises += from.postflopRaises;
  into.bluffRaises += from.bluffRaises;
  into.flips += from.flips;
  into.taggedBluffRaises += from.taggedBluffRaises;
  into.whimOpens += from.whimOpens;
  for (const state of MOOD_STATES) {
    into.states[state].hands += from.states[state].hands;
    into.states[state].voluntary += from.states[state].voluntary;
  }
  for (const street of STREETS) {
    into.streets[street].uncalled += from.streets[street].uncalled;
    into.streets[street].foldedBetter += from.streets[street].foldedBetter;
  }
}

/** Action type differs, or both are a bet/raise and the amount differs. */
function actionDiffers(a: DecisionEvent["action"], b: DecisionEvent["action"]): boolean {
  if (a.type !== b.type) return true;
  if ((a.type === "bet" || a.type === "raise") && (b.type === "bet" || b.type === "raise")) return a.to !== b.to;
  return false;
}

function rowOf(a: Accum) {
  return {
    profile: a.id,
    decisions: a.decisions,
    entropy: pct(share(a.differs, a.decisions)),
    "entropy pre": pct(share(a.preflopDiffers, a.preflopDecisions)),
    "entropy post": pct(share(a.postflopDiffers, a.postflopDecisions)),
    "flip rate": pct(share(a.flips, a.decisions)),
    "bluff-raise rate": pct(share(a.taggedBluffRaises, a.postflopDecisions)),
    "whim-open rate": pct(share(a.whimOpens, a.preflopDecisions)),
    "bluff rate": pct(share(a.bluffActs, a.postflopActs)),
    "fold-better flop": pct(share(a.streets.flop.foldedBetter, a.streets.flop.uncalled)),
    "fold-better turn": pct(share(a.streets.turn.foldedBetter, a.streets.turn.uncalled)),
    "fold-better river": pct(share(a.streets.river.foldedBetter, a.streets.river.uncalled)),
  };
}

function stateRowOf(a: Accum) {
  const totalHands = MOOD_STATES.reduce((t, state) => t + a.states[state].hands, 0);
  const row: Record<string, string | number> = { profile: a.id };
  for (const state of MOOD_STATES) {
    row[`${state} share`] = pct(share(a.states[state].hands, totalHands));
    row[`${state} vpip`] = pct(share(a.states[state].voluntary, a.states[state].hands));
  }
  return row;
}

console.error(`variance study: ${hands} hands, seeds 1..${seeds}, rungs ${rungs.join(", ")}`);
console.log(`\nvariance study: ${hands} hands per run, seeds 1 to ${seeds}, STATION scripted in seat 0, stacks carry, a busted seat re-buys the maximum\n`);
console.log(
  '"entropy" is the share of a bot\'s decisions where a second `decide` call, same profile/view/reads but an independent rng stream, picks a different action type or amount. "flip rate" is play 1 firing (decide.ts\'s own "flip" tag on Decision), "bluff-raise rate" is play 2 (the "bluffRaise" tag) and "whim-open rate" is play 3 (the "whimOpen" tag), each a share of every decision that street sees. "bluff rate" is postflop bets and raises graded below BLUFF_BAR (0.6, see header), kept from before the whim for continuity. "fold-better" is the share of a profile\'s uncalled bets on that street where the folder held the better hand. The state table below splits each profile\'s hands by mood (cold, on tilt, in a loose or a tight gear) and gives VPIP within each.\n',
);

for (const rungId of rungs) {
  const rungName = LADDER.find((t) => t.id === rungId)?.name ?? rungId;
  const acc = new Map<string, Accum>();
  const start = Date.now();

  for (let seed = 1; seed <= seeds; seed++) {
    console.error(`  ${rungId} seed ${seed}`);
    const cast = seatedAt(rungId, `seed-${seed}`);
    const profiles = [PATTERN_PROFILE, ...cast];

    let probeHand = -1;
    let probes: Rng[] = [];

    // A hand's mood state and whether it was voluntarily entered are the same for every decision that
    // seat makes in the hand (mood is fixed at hand start; voluntary is a preflop-only fact), so they
    // are collected as decisions arrive and committed to acc once the hand index moves on.
    let curHand = -1;
    const seatInfo = new Map<number, { id: string; state: MoodState; voluntary: boolean }>();
    const flushHand = () => {
      for (const { id, state, voluntary } of seatInfo.values()) {
        if (!acc.has(id)) acc.set(id, emptyAccum(id));
        const a = acc.get(id) as Accum;
        a.states[state].hands++;
        if (voluntary) a.states[state].voluntary++;
      }
      seatInfo.clear();
    };

    const onDecision = (e: DecisionEvent) => {
      if (!acc.has(e.profile.id)) acc.set(e.profile.id, emptyAccum(e.profile.id));
      const a = acc.get(e.profile.id) as Accum;
      const preflop = e.view.board.length === 0;
      a.decisions++;
      if (preflop) a.preflopDecisions++;
      else a.postflopDecisions++;
      if (e.whim === "flip") a.flips++;
      if (e.whim === "bluffRaise") a.taggedBluffRaises++;
      if (e.whim === "whimOpen") a.whimOpens++;

      if (e.hand !== curHand) {
        flushHand();
        curHand = e.hand;
      }
      const voluntaryNow = preflop && e.action.type !== "fold" && e.action.type !== "check";
      const prev = seatInfo.get(e.seat);
      seatInfo.set(e.seat, { id: e.profile.id, state: stateOf(e.mood), voluntary: (prev?.voluntary ?? false) || voluntaryNow });

      if (e.hand !== probeHand) {
        probeHand = e.hand;
        probes = [];
      }
      if (!probes[e.seat]) probes[e.seat] = seededRng(hashOf(`variance-probe-${seed}-${e.hand}-${e.seat}`));
      const probe = probes[e.seat] as Rng;
      const second = decide(e.profile, e.view, probe, e.reads);
      if (actionDiffers(e.action, second.action)) {
        a.differs++;
        if (preflop) a.preflopDiffers++;
        else a.postflopDiffers++;
      }

      const s = strength(e.profile, e.view, e.reads);
      if (!preflop && (e.action.type === "bet" || e.action.type === "raise")) {
        a.postflopActs++;
        const bluff = s < BLUFF_BAR;
        if (bluff) a.bluffActs++;
        if (e.action.type === "raise") {
          a.postflopRaises++;
          if (bluff) a.bluffRaises++;
        }
      }
    };

    const { rows } = simulateTable(profiles, hands, seed, 15_000, true, new Map([[0, STATION]]), onDecision);
    flushHand();
    for (const row of rows) {
      if (row.id === PATTERN_PROFILE.id) continue;
      if (!acc.has(row.id)) acc.set(row.id, emptyAccum(row.id));
      const a = acc.get(row.id) as Accum;
      for (const street of STREETS) {
        a.streets[street].uncalled += row.streets[street].uncalled;
        a.streets[street].foldedBetter += row.streets[street].foldedBetter;
      }
    }
  }

  const elapsed = (Date.now() - start) / 1000;
  const room = emptyAccum("room");
  for (const a of acc.values()) add(room, a);

  console.log(`${rungName} (${elapsed.toFixed(0)}s)`);
  console.table([...acc.values()].map(rowOf).concat(rowOf(room)));
  console.table([...acc.values()].map(stateRowOf).concat(stateRowOf(room)));
}

console.log(`\nwall clock: ${process.uptime().toFixed(0)}s`);
