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
// Whim opens (measure 2's third leg: a preflop open graded under the bar) are not reported. Preflop,
// `strength` is Chen score / 20, an ordinal scale with no probability meaning, and decide.ts's preflop
// raise bar is not a constant at all but a multi-term formula (BASE, BASE_LOOSENESS, PRICE_WEIGHT,
// COMMIT_WEIGHT, seatShift, shortHanded) with nothing at BLUFF_BAR's scale to duplicate. A first version
// of this script compared Chen/20 against BLUFF_BAR anyway and it was not an approximation, it was
// noise: 90%+ of every profile's preflop opens read "under the bar", because most raising hands' Chen
// scores sit well under 0.6 on a scale where 0.6 was never a meaningful cutoff. Reconstructing decide's
// actual preflop bar here would mean duplicating most of its arithmetic outside decide.ts, which the
// task's own escape hatch ("if the bar itself is not exposed, report bluff rate only") was written to
// let this script skip, so it is skipped.
//
// Measure 4 (marginal share: call-or-fold decisions within MARGINAL of the bar) is not reported for the
// same reason: the call/fold bar is a private formula (BASE, PRICE_WEIGHT, COMMIT_WEIGHT, EDGE, STICKY,
// commit, seatShift, shortHanded), not a constant, and MARGINAL itself (0.08) is not exported either.
//
//   node --experimental-strip-types scripts/variance-study.ts [hands] [seeds] [rung ...]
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
    "bluff rate": pct(share(a.bluffActs, a.postflopActs)),
    "bluff-raise rate": pct(share(a.bluffRaises, a.postflopRaises)),
    "fold-better flop": pct(share(a.streets.flop.foldedBetter, a.streets.flop.uncalled)),
    "fold-better turn": pct(share(a.streets.turn.foldedBetter, a.streets.turn.uncalled)),
    "fold-better river": pct(share(a.streets.river.foldedBetter, a.streets.river.uncalled)),
  };
}

console.error(`variance study: ${hands} hands, seeds 1..${seeds}, rungs ${rungs.join(", ")}`);
console.log(`\nvariance study: ${hands} hands per run, seeds 1 to ${seeds}, STATION scripted in seat 0, stacks carry, a busted seat re-buys the maximum\n`);
console.log(
  '"entropy" is the share of a bot\'s decisions where a second `decide` call, same profile/view/reads but an independent rng stream, picks a different action type or amount. "bluff rate" is postflop bets and raises graded below BLUFF_BAR (0.6, see header). "bluff-raise rate" is that bar applied to raises alone. "fold-better" is the share of a profile\'s uncalled bets on that street where the folder held the better hand. Whim-open rate (a preflop version of bluff rate) and marginal share (measure 4) are not reported; see header for why.\n',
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
    const onDecision = (e: DecisionEvent) => {
      if (!acc.has(e.profile.id)) acc.set(e.profile.id, emptyAccum(e.profile.id));
      const a = acc.get(e.profile.id) as Accum;
      const preflop = e.view.board.length === 0;
      a.decisions++;
      if (preflop) a.preflopDecisions++;
      else a.postflopDecisions++;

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
}

console.log(`\nwall clock: ${process.uptime().toFixed(0)}s`);
