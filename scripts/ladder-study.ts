// Seats a hero against every rung's cast and prints how the room plays back. Read the numbers; this
// asserts nothing. Every rung plays at Kitchen stakes, as bots:stats does, so a difference between
// rooms is the cast and not the blinds. Stacks carry from hand to hand and every seat re-buys the
// maximum when it busts, the hero's seat included: that is the table layer's rule for bots and not
// for the hero, who re-buys from a bankroll, so what a roll survives is climb-study's job.
//   node --experimental-strip-types scripts/ladder-study.ts [hands] [seed]
import { memberOf, seatedAt } from "../src/bots/cast.ts";
import type { Profile } from "../src/bots/profile.ts";
import { LADDER } from "../src/ladder.ts";
import { simulateTable } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 20_000);
const seed = Number(process.argv[3] ?? 1);
if (!positive(hands) || !positive(seed)) {
  console.error("node --experimental-strip-types scripts/ladder-study.ts [hands] [seed]");
  process.exit(1);
}

/** The three heroes. Solid is a made-up reference player; the other two borrow a regular's knobs. */
const HEROES: { label: string; profile: Profile }[] = [
  { label: "solid", profile: { id: "hero", looseness: 0.4, aggression: 0.7, bluff: 0.1, stickiness: 0.2, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 } },
  { label: "station", profile: knobsOf("bot-sam") },
  { label: "maniac", profile: knobsOf("bot-yuki") },
];

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const bb = (cents: number) => (cents / 100).toFixed(1);

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

/** Attentiveness is not borrowed: the heroes are fixed reference players, so the room is what changes between rows. */
function knobsOf(id: string): Profile {
  const { looseness, aggression, bluff, stickiness, pace, position, tilt } = memberOf(id);
  return { id: "hero", looseness, aggression, bluff, stickiness, pace, position, tilt, attentiveness: 0, whim: 0 };
}

console.log(`ladder study: ${hands} hands per rung, seed ${seed}, hero in seat 0 against each cast, stacks carry, a busted seat re-buys the maximum\n`);

/** The solid hero's runs, kept for the tilt table so the same hands back both. */
const solidRuns = new Map<string, ReturnType<typeof simulateTable>>();

for (const hero of HEROES) {
  const rows = LADDER.map((table) => {
    const run = simulateTable([hero.profile, ...seatedAt(table.id, `seed-${seed}`)], hands, seed, 15_000, true);
    if (hero.label === "solid") solidRuns.set(table.id, run);
    const me = run.rows[0] as (typeof run.rows)[number];
    return {
      rung: table.name,
      "BB/100": ((me.net / run.table.bigBlind) * 100).toFixed(1),
      VPIP: pct(me.vpip),
      "faced raise": pct(me.facedRaise),
      "mean pot (BB)": bb(run.table.meanPot),
      showdown: pct(run.table.showdown),
      "big pots": pct(run.table.bigPot),
    };
  });
  console.log(`hero: ${hero.label}`);
  console.table(rows);
}

console.log("\ntilt: hot versus cold, cast members who tilt at all, from the solid hero's runs");
console.table(
  LADDER.flatMap((table) => {
    const run = solidRuns.get(table.id);
    if (!run) return [];
    return run.rows.slice(1).flatMap((s) => {
      if (s.tilted <= 0) return [];
      return [{
        rung: table.name,
        bot: memberOf(s.id).name,
        tilted: pct(s.tilted),
        "VPIP hot": pct(s.hot.vpip),
        "VPIP cold": pct(s.cold.vpip),
        "PFR hot": pct(s.hot.pfr),
        "PFR cold": pct(s.cold.pfr),
        "think hot": Math.round(s.hot.thinkMs),
        "think cold": Math.round(s.cold.thinkMs),
      }];
    });
  }),
);

console.log("\nseats: every seat of every rung, from the solid hero's runs");
console.table(
  LADDER.flatMap((table) => {
    const run = solidRuns.get(table.id);
    if (!run) return [];
    return run.rows.map((s, i) => ({
      rung: table.name,
      seat: i === 0 ? "hero" : memberOf(s.id).name,
      "BB/100": ((s.net / run.table.bigBlind) * 100).toFixed(1),
      VPIP: pct(s.vpip),
      PFR: pct(s.pfr),
      showdown: pct(s.showdown),
      tilted: pct(s.tilted),
      refills: s.refills,
      "mean pot (BB)": bb(run.table.meanPot),
    }));
  }),
);
