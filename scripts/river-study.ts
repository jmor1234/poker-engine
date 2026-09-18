// The river-bettor oracle: a hero identical to STATION except that on the river, when a bet is
// legal, he bets the pot. STATION is his control, so RIVER minus STATION is what the river bet buys,
// and the room's fold rate to his river bets is the number a human table's 82 percent is compared
// with. Each hero sits against a rung's cast as authored and against the same cast with every
// attentiveness forced to 0, exactly as pattern-study.ts builds `unread`, per seed, per rung. Stacks
// carry and a busted seat re-buys the maximum, the hero's seat included. Read the numbers; this
// asserts nothing.
//   node --experimental-strip-types scripts/river-study.ts [hands] [seeds] [rung ...]
import { seatedAt } from "../src/bots/cast.ts";
import { LADDER } from "../src/ladder.ts";
import type { Profile } from "../src/bots/profile.ts";
import { PATTERN_PROFILE, RIVER, STATION } from "../test/bots/patterns.ts";
import { type Script, simulateTable } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 20_000);
const seeds = Number(process.argv[3] ?? 6);
const rungs = process.argv.slice(4).length > 0 ? process.argv.slice(4) : ["club", "society", "vault", "whale", "nosebleeds", "kitchen"];
if (!positive(hands) || !positive(seeds)) {
  console.error("node --experimental-strip-types scripts/river-study.ts [hands] [seeds] [rung ...]");
  process.exit(1);
}

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
/** Sample standard deviation, the spread the seeds themselves show. One seed has none. */
const sd = (xs: number[]) => (xs.length < 2 ? 0 : Math.sqrt(xs.reduce((t, x) => t + (x - mean(xs)) ** 2, 0) / (xs.length - 1)));
const bbSd = (xs: number[]) => `${mean(xs).toFixed(1)} (sd ${sd(xs).toFixed(1)})`;

/** One pattern against one room for one seed. BB/100 is seat 0's mean net over the big blind. */
function run(script: Script, room: readonly Profile[], seed: number) {
  const r = simulateTable([PATTERN_PROFILE, ...room], hands, seed, 15_000, true, new Map([[0, script]]));
  const me = r.rows[0] as (typeof r.rows)[number];
  return { bb100: (me.net / r.table.bigBlind) * 100, me };
}

console.error(`river study: ${hands} hands, seeds 1..${seeds}, rungs ${rungs.join(", ")}`);
console.log(`\nriver study: ${hands} hands per run, seeds 1 to ${seeds}, RIVER and STATION scripted in seat 0, stacks carry, a busted seat re-buys the maximum\n`);
console.log('"uncalled" is bets that won the pot with no later call or raise, as a share of river bets. "folded better" is the share of those uncalled bets where the folder held the better hand; the harness only counts folders on uncalled bets, so it is a share of uncalled bets and not of every fold to a river bet. "folds ahead of odds" is the share of every fold to his river bet where the folder beat at least a third of all hands on the board, the call pot odds alone would make against a pot-sized bet from a player who could hold anything.\n');

for (const rungId of rungs) {
  const rungName = LADDER.find((t) => t.id === rungId)?.name ?? rungId;

  const rows = [];
  for (let seed = 1; seed <= seeds; seed++) {
    console.error(`  ${rungId} seed ${seed}`);
    const cast = seatedAt(rungId, `seed-${seed}`);
    const unread = cast.map((m) => ({ ...m, attentiveness: 0 }));
    const riverAtt = run(RIVER, cast, seed);
    const riverUnread = run(RIVER, unread, seed);
    const stationAtt = run(STATION, cast, seed);
    const stationUnread = run(STATION, unread, seed);
    rows.push({
      seed,
      riverAtt: riverAtt.bb100,
      riverUnread: riverUnread.bb100,
      stationAtt: stationAtt.bb100,
      stationUnread: stationUnread.bb100,
      gapAtt: riverAtt.bb100 - stationAtt.bb100,
      gapUnread: riverUnread.bb100 - stationUnread.bb100,
      riverBets: riverAtt.me.streets.river.bets,
      uncalled: riverAtt.me.streets.river.bets > 0 ? riverAtt.me.streets.river.uncalled / riverAtt.me.streets.river.bets : 0,
      foldedBetter: riverAtt.me.streets.river.uncalled > 0 ? riverAtt.me.streets.river.foldedBetter / riverAtt.me.streets.river.uncalled : 0,
      foldsAhead: riverAtt.me.streets.river.folds > 0 ? riverAtt.me.streets.river.foldsAhead / riverAtt.me.streets.river.folds : 0,
    });
  }

  console.log(rungName);
  console.table(
    rows.map((r) => ({
      seed: r.seed,
      "RIVER att": r.riverAtt.toFixed(1),
      "RIVER unread": r.riverUnread.toFixed(1),
      "STATION att": r.stationAtt.toFixed(1),
      "STATION unread": r.stationUnread.toFixed(1),
      "gap att": r.gapAtt.toFixed(1),
      "gap unread": r.gapUnread.toFixed(1),
      "river bets": r.riverBets,
      uncalled: pct(r.uncalled),
      "folded better": pct(r.foldedBetter),
      "folds ahead of odds": pct(r.foldsAhead),
    })),
  );
  console.table([
    {
      seed: "mean",
      "RIVER att": bbSd(rows.map((r) => r.riverAtt)),
      "RIVER unread": bbSd(rows.map((r) => r.riverUnread)),
      "STATION att": bbSd(rows.map((r) => r.stationAtt)),
      "STATION unread": bbSd(rows.map((r) => r.stationUnread)),
      "gap att": bbSd(rows.map((r) => r.gapAtt)),
      "gap unread": bbSd(rows.map((r) => r.gapUnread)),
      "river bets": Math.round(mean(rows.map((r) => r.riverBets))),
      uncalled: pct(mean(rows.map((r) => r.uncalled))),
      "folded better": pct(mean(rows.map((r) => r.foldedBetter))),
      "folds ahead of odds": pct(mean(rows.map((r) => r.foldsAhead))),
    },
  ]);
}

console.log(`\nwall clock: ${process.uptime().toFixed(0)}s`);
