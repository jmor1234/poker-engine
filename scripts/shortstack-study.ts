// The short-stack study: when stacks are short, do the bots fold to an all-in far more than pot
// odds justify, and do they ever shove themselves? Suspected cause (docs/tournament-design.md, "The
// study"): preflop, a call that puts the stack in has commit = 1, adding COMMIT_WEIGHT (1.15) to a
// bar capped at 0.95, so only the nuts call.
//
// A scripted SHOVE hero (test/bots/patterns.ts) raises all in preflop whenever he can and calls an
// all-in he faces; playing him heads-up and three-handed against a rung's cast at short depths
// measures the bots' own call rate facing his shove, whether their folds were ahead of pot odds by
// preflop equity against a random hand, and the callers' mean equity. A second setting, hero
// scripted STATION (never raises), measures the bots' own open-shove rate and their fold rate as the
// small blind unopened: whether the field ever shoves for itself, or only folds.
//
// Equity is estimated once per canonical starting-hand class (rank pair and suited-ness), 1000
// sampled boards each via evaluateFast, and cached: 169 classes at most per process, so the cost is
// paid once regardless of hand count.
//
//   node --experimental-strip-types scripts/shortstack-study.ts [hands] [seeds] [rungs] [depths] [shapes]
//
// rungs, depths and shapes are comma-separated; shapes are "hu" (heads-up) and "3max" (three-handed).
import { type Card, freshDeck, rank, suit } from "../src/cards.ts";
import { seatedAt } from "../src/bots/cast.ts";
import { decide } from "../src/bots/decide.ts";
import { evaluateFast } from "../src/bots/evaluate-fast.ts";
import { afterHand, COLD, inMood, type Mood } from "../src/bots/mood.ts";
import type { Profile } from "../src/bots/profile.ts";
import { observe, type Reads } from "../src/bots/reads.ts";
import { apply, startHand } from "../src/reducer.ts";
import { type Rng, hashOf, seededRng } from "../src/rng.ts";
import type { PublicSeat } from "../src/types.ts";
import { playerView } from "../src/view.ts";
import { PATTERN_PROFILE, SHOVE, STATION } from "../test/bots/patterns.ts";
import type { Script } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 3000);
const seeds = Number(process.argv[3] ?? 3);
const rungs = (process.argv[4] ?? "grind,vault,nosebleeds").split(",").filter(Boolean);
const depths = (process.argv[5] ?? "6,10,15,25").split(",").map(Number).filter((n) => n > 0);
const shapeNames = (process.argv[6] ?? "hu,3max").split(",").filter(Boolean);
if (!positive(hands) || !positive(seeds) || depths.length === 0) {
  console.error("node --experimental-strip-types scripts/shortstack-study.ts [hands] [seeds] [rungs] [depths] [shapes]");
  process.exit(1);
}
function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

const BIG_BLIND = 100;
const SMALL_BLIND = 50;

interface Shape {
  name: string;
  n: number;
}
const SHAPES: Readonly<Record<string, Shape>> = { hu: { name: "heads-up", n: 2 }, "3max": { name: "three-handed", n: 3 } };
const shapes = shapeNames.map((s) => SHAPES[s]).filter((s): s is Shape => s !== undefined);

// --- Equity vs a random hand, cached by canonical starting-hand class. ---

const EQUITY_TRIALS = 1000;
const EQUITY_CACHE = new Map<string, number>();
const equityRng = seededRng(hashOf("shortstack-equity"));

function classKey(hole: readonly Card[]): string {
  const r1 = rank(hole[0] as Card);
  const r2 = rank(hole[1] as Card);
  const suited = suit(hole[0] as Card) === suit(hole[1] as Card);
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  return hi === lo ? `${hi}p` : `${hi}-${lo}-${suited ? "s" : "o"}`;
}

/** The first `n` of `pool`, in a random order: a partial Fisher-Yates, so a big deck costs O(n). */
function drawRandom<T>(pool: readonly T[], n: number, rng: Rng): T[] {
  const arr = [...pool];
  for (let i = 0; i < n; i++) {
    const j = i + rng.int(arr.length - i);
    const tmp = arr[i] as T;
    arr[i] = arr[j] as T;
    arr[j] = tmp;
  }
  return arr.slice(0, n);
}

/** This hand's equity against one random opponent hand, averaged over EQUITY_TRIALS random boards. */
function equityVsRandom(hole: readonly Card[]): number {
  const key = classKey(hole);
  const cached = EQUITY_CACHE.get(key);
  if (cached !== undefined) return cached;
  const rest = freshDeck().filter((c) => c !== hole[0] && c !== hole[1]);
  let winTies = 0;
  for (let t = 0; t < EQUITY_TRIALS; t++) {
    const drawn = drawRandom(rest, 7, equityRng);
    const opp = [drawn[0], drawn[1]] as [Card, Card];
    const board = drawn.slice(2, 7);
    const mine = evaluateFast([hole[0] as Card, hole[1] as Card, ...board]);
    const theirs = evaluateFast([...opp, ...board]);
    if (mine > theirs) winTies += 1;
    else if (mine === theirs) winTies += 0.5;
  }
  const eq = winTies / EQUITY_TRIALS;
  EQUITY_CACHE.set(key, eq);
  return eq;
}

// --- The two spots. ---

interface ShoveStats {
  facedShove: number;
  calls: number;
  folds: number;
  foldsAheadOfOdds: number;
  callEquitySum: number;
}
const emptyShoveStats = (): ShoveStats => ({ facedShove: 0, calls: 0, folds: 0, foldsAheadOfOdds: 0, callEquitySum: 0 });

interface OwnStats {
  openOpportunities: number;
  openShoves: number;
  sbUnopenedOpportunities: number;
  sbUnopenedFolds: number;
  sbUnopenedOpens: number;
}
const emptyOwnStats = (): OwnStats => ({ openOpportunities: 0, openShoves: 0, sbUnopenedOpportunities: 0, sbUnopenedFolds: 0, sbUnopenedOpens: 0 });

/** The same shape as `OwnStats`, minus the shove-only count, kept per bot id: a profile's own open rate. */
interface ProfileStats {
  openOpportunities: number;
  opens: number;
  sbUnopenedOpportunities: number;
  sbUnopenedFolds: number;
}
const emptyProfileStats = (): ProfileStats => ({ openOpportunities: 0, opens: 0, sbUnopenedOpportunities: 0, sbUnopenedFolds: 0 });

/**
 * Plays `hands` short-stacked hands, seat 0 scripted as `heroScript` and every other seat the bot
 * brain, stacks reset every hand to `stack`, reads and mood carried within the run. Collects both
 * spots in one pass: the shove stats are only ever nonzero when the hero is SHOVE (he is the only one
 * who shoves preflop unprompted in these runs); the own-field stats measure every non-hero seat's own
 * preflop opens and the small blind's fold when unopened, meaningful in the STATION setting where the
 * hero never raises and so never itself becomes the shove the field is reacting to. `byProfile` is the
 * same measurement broken out per bot id, for the SHORT_HANDED calibration: the room's spread is the
 * per-profile open rate, not the field average.
 */
function runSpot(
  profiles: readonly Profile[],
  n: number,
  stack: number,
  seed: number,
  heroScript: Script,
): { shove: ShoveStats; own: OwnStats; byProfile: Map<string, ProfileStats> } {
  const dealRng = seededRng(seed);
  const brainRng = seededRng(seed + 0x9e3779b9);
  const shove = emptyShoveStats();
  const own = emptyOwnStats();
  const byProfile = new Map<string, ProfileStats>(profiles.slice(1).map((p) => [p.id, emptyProfileStats()]));
  let moods: Mood[] = new Array(n).fill(COLD);
  let reads: Reads = {};

  for (let h = 0; h < hands; h++) {
    const button = h % n;
    const smallBlindSeat = n === 2 ? button : (button + 1) % n;
    const hot = profiles.map((p, i) => inMood(p, moods[i] ?? COLD));
    let s = startHand({ smallBlind: SMALL_BLIND, bigBlind: BIG_BLIND, button, seats: profiles.map((p) => ({ playerId: p.id, stack })) }, dealRng);
    let heroShoved = false;

    while (s.street !== "complete") {
      const seat = s.toAct;
      const view = playerView(s, seat);
      const preflop = view.board.length === 0;
      const isHero = seat === 0;
      const action = isHero ? heroScript(view) : decide(hot[seat] as Profile, view, brainRng, reads).action;

      if (preflop && !isHero) {
        const unopened = view.currentBet === view.bigBlind;
        const stats = byProfile.get((profiles[seat] as Profile).id);
        if (unopened && view.legal.raise) {
          own.openOpportunities++;
          if (stats) stats.openOpportunities++;
          if (action.type === "raise") {
            if (stats) stats.opens++;
            if (action.to >= view.legal.raise.max) own.openShoves++;
          }
        }
        if (unopened && seat === smallBlindSeat) {
          own.sbUnopenedOpportunities++;
          if (stats) stats.sbUnopenedOpportunities++;
          if (action.type === "fold") {
            own.sbUnopenedFolds++;
            if (stats) stats.sbUnopenedFolds++;
          }
          if (action.type === "raise") own.sbUnopenedOpens++;
        }

        if (heroShoved && (action.type === "call" || action.type === "fold")) {
          shove.facedShove++;
          const hole = view.holeCards;
          if (action.type === "fold") {
            shove.folds++;
            const me = view.seats[view.seat] as PublicSeat;
            const toCall = view.legal.call ? view.legal.call.to - me.streetCommitted : 0;
            const price = toCall > 0 ? toCall / (view.pot + toCall) : 0;
            if (equityVsRandom(hole) >= price) shove.foldsAheadOfOdds++;
          } else {
            shove.calls++;
            shove.callEquitySum += equityVsRandom(hole);
          }
        }
      }

      if (preflop && isHero && (action.type === "raise" || action.type === "bet")) heroShoved = true;

      s = apply(s, action, 0);
    }

    moods = afterHand(profiles, moods, s, brainRng);
    reads = observe(reads, s);
  }

  return { shove, own, byProfile };
}

// --- Run the grid, one rung at a time, and print. ---

const pct = (num: number, den: number) => (den > 0 ? `${((num / den) * 100).toFixed(1)}%` : "n/a");

console.error(`shortstack study: ${hands} hands, seeds 1..${seeds}, rungs ${rungs.join(", ")}, depths ${depths.join(", ")} bb, shapes ${shapes.map((s) => s.name).join(", ")}`);
console.log(`\nshortstack study: ${hands} hands per run, seeds 1 to ${seeds} summed, blinds 50/100, stacks reset every hand\n`);

for (const rungId of rungs) {
  const shoveRows: Record<string, unknown>[] = [];
  const ownRows: Record<string, unknown>[] = [];
  const profileRows: Record<string, unknown>[] = [];

  for (const shape of shapes) {
    for (const depth of depths) {
      const stack = depth * BIG_BLIND;
      const shoveTotal = emptyShoveStats();
      const ownTotal = emptyOwnStats();
      const profileTotals = new Map<string, ProfileStats & { name: string }>();

      for (let seed = 1; seed <= seeds; seed++) {
        console.error(`  ${rungId} ${shape.name} ${depth}bb seed ${seed}`);
        const cast = seatedAt(rungId, `seed-${seed}`).slice(0, shape.n - 1);
        const profiles = [PATTERN_PROFILE, ...cast];

        const shoveRun = runSpot(profiles, shape.n, stack, seed, SHOVE);
        shoveTotal.facedShove += shoveRun.shove.facedShove;
        shoveTotal.calls += shoveRun.shove.calls;
        shoveTotal.folds += shoveRun.shove.folds;
        shoveTotal.foldsAheadOfOdds += shoveRun.shove.foldsAheadOfOdds;
        shoveTotal.callEquitySum += shoveRun.shove.callEquitySum;

        const stationRun = runSpot(profiles, shape.n, stack, seed, STATION);
        ownTotal.openOpportunities += stationRun.own.openOpportunities;
        ownTotal.openShoves += stationRun.own.openShoves;
        ownTotal.sbUnopenedOpportunities += stationRun.own.sbUnopenedOpportunities;
        ownTotal.sbUnopenedFolds += stationRun.own.sbUnopenedFolds;
        ownTotal.sbUnopenedOpens += stationRun.own.sbUnopenedOpens;

        // Per profile, keyed by cast slot rather than id: the ladder's twelve-member rooms draw five
        // different bots per seed, so "seat 0 of the field" is the stable identity across seeds and
        // "id" is only a label for the row.
        for (const [i, member] of cast.entries()) {
          const seat = stationRun.byProfile.get(member.id);
          if (!seat) continue;
          const key = `slot-${i}`;
          const total = profileTotals.get(key) ?? { ...emptyProfileStats(), name: member.name };
          total.openOpportunities += seat.openOpportunities;
          total.opens += seat.opens;
          total.sbUnopenedOpportunities += seat.sbUnopenedOpportunities;
          total.sbUnopenedFolds += seat.sbUnopenedFolds;
          total.name = member.name;
          profileTotals.set(key, total);
        }
      }

      shoveRows.push({
        shape: shape.name,
        depth: `${depth}bb`,
        "faced shove": shoveTotal.facedShove,
        "call rate": pct(shoveTotal.calls, shoveTotal.facedShove),
        "folds ahead of odds": pct(shoveTotal.foldsAheadOfOdds, shoveTotal.folds),
        "mean call equity": shoveTotal.calls > 0 ? (shoveTotal.callEquitySum / shoveTotal.calls).toFixed(3) : "n/a",
      });
      ownRows.push({
        shape: shape.name,
        depth: `${depth}bb`,
        "open-shove rate": pct(ownTotal.openShoves, ownTotal.openOpportunities),
        "SB open rate unopened": pct(ownTotal.sbUnopenedOpens, ownTotal.sbUnopenedOpportunities),
        "SB fold rate unopened": pct(ownTotal.sbUnopenedFolds, ownTotal.sbUnopenedOpportunities),
      });
      for (const [, p] of [...profileTotals].sort(([a], [b]) => a.localeCompare(b))) {
        profileRows.push({
          shape: shape.name,
          depth: `${depth}bb`,
          bot: p.name,
          "open rate": pct(p.opens, p.openOpportunities),
          "SB fold rate unopened": pct(p.sbUnopenedFolds, p.sbUnopenedOpportunities),
        });
      }
    }
  }

  const rungName = rungId;
  console.log(`\n${rungName}: facing the hero's shove (SHOVE hero)`);
  console.table(shoveRows);
  console.log(`${rungName}: the bots' own preflop opens (STATION hero)`);
  console.table(ownRows);
  console.log(`${rungName}: preflop opens by profile (STATION hero)`);
  console.table(profileRows);
}

console.log(`\nwall clock: ${process.uptime().toFixed(0)}s`);
