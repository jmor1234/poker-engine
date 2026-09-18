// Sweeps hero knobs against one table's cast and prints how each combination scores. Read the
// numbers; this asserts nothing. Every run plays at Kitchen stakes, as the rest of the tuning tools
// do, so a difference between rows is the hero's knobs and not the blinds. Stacks carry from hand to
// hand and every seat re-buys the maximum when it busts, the hero's seat included: that is the table
// layer's rule for bots and not for the hero, who re-buys from a bankroll, so what a roll survives
// is climb-study's job.
//   node --experimental-strip-types scripts/profile-grid.ts [tableId] [hands] [seed]
import { seatedAt } from "../src/bots/cast.ts";
import type { Profile } from "../src/bots/profile.ts";
import { simulateTable } from "../test/bots/simulate.ts";

const tableId = process.argv[2] ?? "kitchen";
const hands = Number(process.argv[3] ?? 30_000);
const seed = Number(process.argv[4] ?? 1);
if (!positive(hands) || !positive(seed)) {
  console.error("node --experimental-strip-types scripts/profile-grid.ts [tableId] [hands] [seed]");
  process.exit(1);
}

const LOOSENESS = [0.3, 0.4, 0.5, 0.6, 0.7];
const AGGRESSION = [0.3, 0.5, 0.7, 0.9];
const STICKINESS = [0.2, 0.5, 0.8];

const cast = seatedAt(tableId, `seed-${seed}`);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

const grid: Profile[] = [];
for (const looseness of LOOSENESS) {
  for (const aggression of AGGRESSION) {
    for (const stickiness of STICKINESS) {
      grid.push({ id: "hero", looseness, aggression, bluff: 0.1, stickiness, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 });
    }
  }
}

console.error(`profile grid: ${grid.length} profiles, ${hands} hands each, table ${tableId}, seed ${seed}`);

const rows = grid.map((hero, i) => {
  if (i > 0 && i % 10 === 0) console.error(`  ${i}/${grid.length} profiles done`);
  const run = simulateTable([hero, ...cast], hands, seed, 15_000, true);
  const me = run.rows[0] as (typeof run.rows)[number];
  return {
    looseness: hero.looseness,
    aggression: hero.aggression,
    stickiness: hero.stickiness,
    bb100: (me.net / run.table.bigBlind) * 100,
    VPIP: pct(me.vpip),
    PFR: pct(me.pfr),
    showdown: pct(me.showdown),
  };
});
console.error(`  ${grid.length}/${grid.length} profiles done`);

rows.sort((a, b) => b.bb100 - a.bb100);

console.log(`\nprofile grid: table ${tableId}, ${hands} hands per profile, seed ${seed}, hero in seat 0\n`);
console.table(
  rows.map((r) => ({
    looseness: r.looseness,
    aggression: r.aggression,
    stickiness: r.stickiness,
    "BB/100": r.bb100.toFixed(1),
    VPIP: r.VPIP,
    PFR: r.PFR,
    showdown: r.showdown,
  })),
);
