// Measures what the room's reads are worth against a hero who is a pattern and nothing else. Read
// the numbers; this asserts nothing. Each pattern sits in seat 0 twice per seed: once against the
// rung's cast as authored, once against the same cast with every attentiveness forced to 0. The gap
// is unread minus attentive, so a positive gap means the attentive room takes more off the pattern
// than the blind one, which is what the reads bought. Every rung plays at Kitchen stakes, as the
// other studies do, so a difference between rooms is the players. Stacks carry and a busted seat
// re-buys the maximum, the hero's seat included.
//   node --experimental-strip-types scripts/pattern-study.ts [hero] [hands] [seeds] [rung]
import { seatedAt } from "../src/bots/cast.ts";
import type { Profile } from "../src/bots/profile.ts";
import { PATTERNS, PATTERN_PROFILE } from "../test/bots/patterns.ts";
import { type Script, simulateTable } from "../test/bots/simulate.ts";

const hero = process.argv[2] ?? "all";
const hands = Number(process.argv[3] ?? 20_000);
const seeds = Number(process.argv[4] ?? 6);
const rung = process.argv[5] ?? "nosebleeds";
const names = hero === "all" ? Object.keys(PATTERNS) : [hero];
if (!positive(hands) || !positive(seeds) || names.some((n) => !Object.hasOwn(PATTERNS, n))) {
  console.error(`node --experimental-strip-types scripts/pattern-study.ts [${["all", ...Object.keys(PATTERNS)].join("|")}] [hands] [seeds] [rung]`);
  process.exit(1);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
/** Sample standard deviation, the spread the seeds themselves show. One seed has none. */
const sd = (xs: number[]) => (xs.length < 2 ? 0 : Math.sqrt(xs.reduce((t, x) => t + (x - mean(xs)) ** 2, 0) / (xs.length - 1)));

/** One pattern against one room for one seed. BB/100 is seat 0's mean net over the big blind. */
function run(script: Script, room: readonly Profile[], seed: number) {
  const r = simulateTable([PATTERN_PROFILE, ...room], hands, seed, 15_000, true, new Map([[0, script]]));
  const me = r.rows[0] as (typeof r.rows)[number];
  return { bb100: (me.net / r.table.bigBlind) * 100, me, pot: r.table.meanPot / r.table.bigBlind };
}

console.error(`pattern study: ${names.join(", ")}, ${hands} hands, seeds 1..${seeds}, room ${rung}`);
console.log(`\npattern study: ${hands} hands per run, seeds 1 to ${seeds}, room ${rung}, hero scripted in seat 0, stacks carry, a busted seat re-buys the maximum\n`);

const summary: Record<string, string | number>[] = [];

for (const name of names) {
  const script = PATTERNS[name] as Script;
  const rows = [];
  for (let seed = 1; seed <= seeds; seed++) {
    console.error(`  ${name} seed ${seed}`);
    const cast = seatedAt(rung, `seed-${seed}`);
    const unread: readonly Profile[] = cast.map((m) => ({ ...m, attentiveness: 0 }));
    const attentive = run(script, cast, seed);
    const blind = run(script, unread, seed);
    rows.push({
      seed,
      attentive: attentive.bb100,
      unread: blind.bb100,
      gap: blind.bb100 - attentive.bb100,
      preflopAllIn: attentive.me.preflopAllIn,
      postflopAllIn: attentive.me.postflopAllIn,
      showdown: attentive.me.showdown,
      pot: attentive.pot,
    });
  }

  console.log(`hero: ${name}`);
  console.table(
    rows.map((r) => ({
      seed: r.seed,
      "BB/100 attentive": r.attentive.toFixed(1),
      "BB/100 unread": r.unread.toFixed(1),
      gap: r.gap.toFixed(1),
      "preflop all-in": pct(r.preflopAllIn),
      "postflop all-in": pct(r.postflopAllIn),
      showdown: pct(r.showdown),
      "mean pot (BB)": r.pot.toFixed(1),
    })),
  );

  const gaps = rows.map((r) => r.gap);
  const attentives = rows.map((r) => r.attentive);
  summary.push({
    hero: name,
    room: rung,
    "attentive mean": mean(attentives).toFixed(2),
    "attentive sd": sd(attentives).toFixed(2),
    "unread mean": mean(rows.map((r) => r.unread)).toFixed(2),
    "gap mean": mean(gaps).toFixed(2),
    "gap sd": sd(gaps).toFixed(2),
    "gap lowest": Math.min(...gaps).toFixed(2),
  });
}

console.log(`\nsummary: ${seeds} seeds of ${hands} hands, room ${rung}\n`);
console.table(summary);
console.log(`\nwall clock: ${process.uptime().toFixed(0)}s`);
