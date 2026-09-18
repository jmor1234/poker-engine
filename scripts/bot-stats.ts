// Plays seeded hands with a table's cast plus one extra seat and prints how each profile behaves.
// The tuning tool for docs/bots-design.md: the numbers are read, not asserted. Every rung plays at
// Kitchen stakes, so a difference between rooms is the players and not the blinds. Stacks carry from
// hand to hand and every seat re-buys the maximum when it busts, the hero's seat included: that is the
// table layer's rule for bots and not for the hero, who re-buys from a bankroll, so what a roll
// survives is scripts/climb-study.ts's job.
//   npm run bots:stats -- [hands] [seed] [tableId]
import { seatedAt } from "../src/bots/cast.ts";
import { GUEST, simulate } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 2000);
const seed = Number(process.argv[3] ?? 1);
const tableId = process.argv[4] ?? "kitchen";
if (!positive(hands) || !positive(seed)) {
  console.error("npm run bots:stats -- [hands] [seed] [tableId]");
  process.exit(1);
}
const cast = seatedAt(tableId, `seed-${seed}`);
const profiles = [...cast, GUEST];
const names = new Map(cast.map((m) => [m.id, m.name]));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

console.log(`${tableId}: ${hands} hands, seed ${seed}, ${profiles.length} seats, stacks carry, a busted seat re-buys the maximum\n`);
console.table(
  simulate(profiles, hands, seed, 15_000, true).map((s) => ({
    bot: names.get(s.id) ?? "Guest",
    VPIP: pct(s.vpip),
    PFR: pct(s.pfr),
    "preflop all-in": pct(s.preflopAllIn),
    showdown: pct(s.showdown),
    tilted: pct(s.tilted),
  })),
);
