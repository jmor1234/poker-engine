// Plays seeded hands with the cast plus one extra seat and prints how each profile behaves.
// The tuning tool for docs/bots-design.md: the numbers are read, not asserted.
//   npm run bots:stats -- [hands] [seed]
import { CAST } from "../src/bots/cast.ts";
import { GUEST, simulate } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 2000);
const seed = Number(process.argv[3] ?? 1);
const profiles = [...CAST, GUEST];
const names = new Map(CAST.map((m) => [m.id, m.name]));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

console.log(`${hands} hands, seed ${seed}, ${profiles.length} seats, 150 big blinds each\n`);
console.table(
  simulate(profiles, hands, seed).map((s) => ({
    bot: names.get(s.id) ?? "Guest",
    VPIP: pct(s.vpip),
    PFR: pct(s.pfr),
    "preflop all-in": pct(s.preflopAllIn),
    showdown: pct(s.showdown),
    tilted: pct(s.tilted),
  })),
);
