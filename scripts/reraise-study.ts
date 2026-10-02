// The re-raise oracle: RERAISE (raises three times the current bet preflop whenever a raise is legal,
// whatever he holds; STATION postflop) against a rung's cast, with STATION as his control, paired by
// seed. Stacks carry at 150 big blinds and a busted seat re-buys the maximum. Every bot decision both
// runs make goes through the onDecision hook, so the room's preflop play in raised pots is measured
// bot against bot as well as against the hero:
//   folds with 15%+ of the stack the folder started the hand with already in, per 1,000 hands, by what
//   it held (stacks carry, so a short stack's fold counts at its own depth);
//   decisions facing one raise, two, three or more, and how often each was a raise;
//   of raises facing two or more raises, the share inside the top 5% of the brain's own preflop ordering
//   (PERCENTILE; the hand groups below are authored independently of it);
//   facing two or more raises, fold / call / raise by what the bot held.
// Read the numbers; this asserts nothing. docs/bots-design.md section K, "The re-raiser".
//   node --experimental-strip-types scripts/reraise-study.ts [hands] [seeds] [rung ...]
import { seatedAt } from "../src/bots/cast.ts";
import { percentileOf } from "../src/bots/range.ts";
import { type Card, rank, suit } from "../src/cards.ts";
import { LADDER } from "../src/ladder.ts";
import type { Profile } from "../src/bots/profile.ts";
import { PATTERN_PROFILE, RERAISE, STATION } from "../test/bots/patterns.ts";
import { type DecisionEvent, type Script, simulateTable } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 5_000);
const seeds = Number(process.argv[3] ?? 3);
const rungs = process.argv.slice(4).length > 0 ? process.argv.slice(4) : ["nosebleeds"];
if (!(hands > 0) || !(seeds > 0)) {
  console.error("node --experimental-strip-types scripts/reraise-study.ts [hands] [seeds] [rung ...]");
  process.exit(1);
}

type Group = "QQ+/AK" | "TT-JJ/AQ/AJs/KQs" | "22-99" | "other";
const GROUPS: readonly Group[] = ["QQ+/AK", "TT-JJ/AQ/AJs/KQs", "22-99", "other"];

/** A hand-authored grouping, independent of the brain's own ordering, so the oracle does not grade the brain by itself. */
function groupOf(a: Card, b: Card, suited: boolean): Group {
  const hi = Math.max(rank(a), rank(b));
  const lo = Math.min(rank(a), rank(b));
  if (hi === lo) return hi >= 12 ? "QQ+/AK" : hi >= 10 ? "TT-JJ/AQ/AJs/KQs" : "22-99";
  if (hi === 14 && lo === 13) return "QQ+/AK";
  if (hi === 14 && lo === 12) return "TT-JJ/AQ/AJs/KQs";
  if (suited && ((hi === 14 && lo === 11) || (hi === 13 && lo === 12))) return "TT-JJ/AQ/AJs/KQs";
  return "other";
}

interface Tally {
  bigFolds: Record<Group, number>;
  /** Decisions and raises facing one raise (the 3-bet decision), two (4-bet) and three or more (5-bet+). */
  facing: { decisions: number; raises: number }[];
  reraisesTop5: number;
  reraises: number;
  /** Facing two or more raises: fold, call, raise by group. */
  deep: Record<Group, { fold: number; call: number; raise: number }>;
}

function emptyTally(): Tally {
  const byGroup = <T>(f: () => T) => Object.fromEntries(GROUPS.map((g) => [g, f()])) as Record<Group, T>;
  return {
    bigFolds: byGroup(() => 0),
    facing: [0, 1, 2].map(() => ({ decisions: 0, raises: 0 })),
    reraisesTop5: 0,
    reraises: 0,
    deep: byGroup(() => ({ fold: 0, call: 0, raise: 0 })),
  };
}

function observe(t: Tally, e: DecisionEvent): void {
  const v = e.view;
  if (v.board.length !== 0) return;
  const raises = v.bets.reduce((s, n) => s + n, 0);
  const me = v.seats[v.seat]!;
  const [a, b] = v.holeCards as [Card, Card];
  const group = groupOf(a, b, suit(a) === suit(b));
  const type = e.action.type;
  if (type === "fold" && me.handCommitted / (me.stack + me.handCommitted) >= 0.15) t.bigFolds[group]++;
  if (raises >= 1 && v.legal.call) {
    const level = t.facing[Math.min(raises, 3) - 1]!;
    level.decisions++;
    if (type === "raise") level.raises++;
  }
  if (raises >= 2 && v.legal.call) {
    const row = t.deep[group];
    if (type === "fold") row.fold++;
    else if (type === "call") row.call++;
    else if (type === "raise") row.raise++;
    if (type === "raise") {
      t.reraises++;
      if (percentileOf(a, b) <= 0.05) t.reraisesTop5++;
    }
  }
}

function run(script: Script, room: readonly Profile[], seed: number, t: Tally): number {
  const r = simulateTable([PATTERN_PROFILE, ...room], hands, seed, 15_000, true, new Map([[0, script]]), (e) => observe(t, e));
  return ((r.rows[0]!.net / r.table.bigBlind) * 100);
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sd = (xs: number[]) => (xs.length < 2 ? 0 : Math.sqrt(xs.reduce((s, x) => s + (x - mean(xs)) ** 2, 0) / (xs.length - 1)));
const pct = (n: number, d: number) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : "n/a");

function report(label: string, t: Tally, handsPlayed: number): void {
  console.log(`  ${label}`);
  const per1k = (n: number) => ((n / handsPlayed) * 1000).toFixed(2);
  console.log(
    `    folds with 15%+ of the stack in, per 1,000 hands: ${GROUPS.map((g) => `${g} ${per1k(t.bigFolds[g])}`).join(", ")}`,
  );
  console.log(
    `    raise rate facing 1 / 2 / 3+ raises: ${t.facing.map((f) => `${pct(f.raises, f.decisions)} of ${f.decisions}`).join(" / ")}`,
  );
  console.log(`    raises facing 2+ raises inside the top 5%: ${pct(t.reraisesTop5, t.reraises)} of ${t.reraises}`);
  console.log(
    `    facing 2+ raises, fold/call/raise: ${GROUPS.map((g) => {
      const r = t.deep[g];
      const n = r.fold + r.call + r.raise;
      return `${g} ${pct(r.fold, n)}/${pct(r.call, n)}/${pct(r.raise, n)} (${n})`;
    }).join(", ")}`,
  );
}

console.error(`reraise study: ${hands} hands, seeds 1..${seeds}, rungs ${rungs.join(", ")}`);
console.log(`\nreraise study: ${hands} hands per run, seeds 1 to ${seeds}, RERAISE and STATION scripted in seat 0, 150 bb, stacks carry\n`);
for (const rungId of rungs) {
  const name = LADDER.find((t) => t.id === rungId)?.name ?? rungId;
  const withHero = emptyTally();
  const control = emptyTally();
  const gaps: number[] = [];
  const reraise: number[] = [];
  const station: number[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    console.error(`  ${rungId} seed ${seed}`);
    const cast = seatedAt(rungId, `seed-${seed}`);
    const a = run(RERAISE, cast, seed, withHero);
    const b = run(STATION, cast, seed, control);
    reraise.push(a);
    station.push(b);
    gaps.push(a - b);
  }
  const se = sd(gaps) / Math.sqrt(gaps.length);
  console.log(name);
  console.log(
    `  BB/100: RERAISE ${mean(reraise).toFixed(1)}, STATION ${mean(station).toFixed(1)}, gap ${mean(gaps).toFixed(1)} (SE ${se.toFixed(1)}), per seed ${gaps.map((g) => g.toFixed(0)).join(" ")}`,
  );
  report("bots, RERAISE in seat 0", withHero, hands * seeds);
  report("bots, STATION in seat 0", control, hands * seeds);
}
console.log(`\nwall clock: ${process.uptime().toFixed(0)}s`);
