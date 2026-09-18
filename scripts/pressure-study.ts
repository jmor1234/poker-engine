// The pressure oracle: a hero identical to STATION except that postflop, whenever a bet is legal, he
// bets the pot; facing a bet he calls, like STATION. Preflop he is STATION exactly: calls any raise,
// never folds to one, never raises himself. STATION is his control, so PRESSURE minus STATION is what
// pot-sized pressure buys on the flop and the turn as well as the river, and the per-street fold
// shares are what the suspected COMMIT_WEIGHT leak on the flop and turn is measured against, the way
// the river exemption was measured before it shipped (docs/bots-design.md section K). Each hero sits
// against a rung's cast as authored and against the same cast with every attentiveness forced to 0,
// per seed, per rung. Stacks carry and a busted seat re-buys the maximum, the hero's seat included.
// Read the numbers; this asserts nothing.
//   node --experimental-strip-types scripts/pressure-study.ts [hands] [seeds] [rung ...]
import { seatedAt } from "../src/bots/cast.ts";
import { LADDER } from "../src/ladder.ts";
import type { Profile } from "../src/bots/profile.ts";
import { PATTERN_PROFILE, PRESSURE, STATION } from "../test/bots/patterns.ts";
import { type PressureStreet, type Script, simulateTable } from "../test/bots/simulate.ts";

const hands = Number(process.argv[2] ?? 20_000);
const seeds = Number(process.argv[3] ?? 6);
const rungs = process.argv.slice(4).length > 0 ? process.argv.slice(4) : ["club", "society", "vault", "whale", "nosebleeds", "kitchen"];
if (!positive(hands) || !positive(seeds)) {
  console.error("node --experimental-strip-types scripts/pressure-study.ts [hands] [seeds] [rung ...]");
  process.exit(1);
}

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

const STREETS: readonly PressureStreet[] = ["flop", "turn", "river"];
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
/** Sample standard deviation, the spread the seeds themselves show. One seed has none. */
const sd = (xs: number[]) => (xs.length < 2 ? 0 : Math.sqrt(xs.reduce((t, x) => t + (x - mean(xs)) ** 2, 0) / (xs.length - 1)));
const bbSd = (xs: number[]) => `${mean(xs).toFixed(1)} (sd ${sd(xs).toFixed(1)})`;
const share = (num: number, den: number) => (den > 0 ? num / den : 0);

/** One pattern against one room for one seed. BB/100 is seat 0's mean net over the big blind. */
function run(script: Script, room: readonly Profile[], seed: number) {
  const r = simulateTable([PATTERN_PROFILE, ...room], hands, seed, 15_000, true, new Map([[0, script]]));
  const me = r.rows[0] as (typeof r.rows)[number];
  return { bb100: (me.net / r.table.bigBlind) * 100, me };
}

interface StreetTotal {
  bets: number;
  folds: number;
  uncalled: number;
  foldedBetter: number;
  foldsAhead: number;
  foldsForRest: number;
}
const zeroTotal = (): StreetTotal => ({ bets: 0, folds: 0, uncalled: 0, foldedBetter: 0, foldsAhead: 0, foldsForRest: 0 });

console.error(`pressure study: ${hands} hands, seeds 1..${seeds}, rungs ${rungs.join(", ")}`);
console.log(`\npressure study: ${hands} hands per run, seeds 1 to ${seeds}, PRESSURE and STATION scripted in seat 0, stacks carry, a busted seat re-buys the maximum\n`);
console.log(
  '"folds/bets" is folds to the hero\'s bet on that street as a share of his bets there. "folded better" is the share of his uncalled bets on that street where the folder held the better hand. "folds ahead of odds" is the share of folds where the folder beat at least a third of all hands on the board, the call pot odds alone would make against a pot-sized bet from a player who could hold anything. "folds for the rest" is the share of folds where the call would have cost at least 80% of the folder\'s own remaining stack at the moment of the fold.\n',
);

for (const rungId of rungs) {
  const rungName = LADDER.find((t) => t.id === rungId)?.name ?? rungId;

  const rows = [];
  const totals: Record<PressureStreet, StreetTotal> = { flop: zeroTotal(), turn: zeroTotal(), river: zeroTotal() };
  for (let seed = 1; seed <= seeds; seed++) {
    console.error(`  ${rungId} seed ${seed}`);
    const cast = seatedAt(rungId, `seed-${seed}`);
    const unread = cast.map((m) => ({ ...m, attentiveness: 0 }));
    const pressureAtt = run(PRESSURE, cast, seed);
    const pressureUnread = run(PRESSURE, unread, seed);
    const stationAtt = run(STATION, cast, seed);
    const stationUnread = run(STATION, unread, seed);
    rows.push({
      seed,
      pressureAtt: pressureAtt.bb100,
      pressureUnread: pressureUnread.bb100,
      stationAtt: stationAtt.bb100,
      stationUnread: stationUnread.bb100,
      gapAtt: pressureAtt.bb100 - stationAtt.bb100,
      gapUnread: pressureUnread.bb100 - stationUnread.bb100,
    });
    for (const street of STREETS) {
      const s = pressureAtt.me.streets[street];
      const t = totals[street];
      t.bets += s.bets;
      t.folds += s.folds;
      t.uncalled += s.uncalled;
      t.foldedBetter += s.foldedBetter;
      t.foldsAhead += s.foldsAhead;
      t.foldsForRest += s.foldsForRest;
    }
  }

  console.log(rungName);
  console.table(
    rows.map((r) => ({
      seed: r.seed,
      "PRESSURE att": r.pressureAtt.toFixed(1),
      "PRESSURE unread": r.pressureUnread.toFixed(1),
      "STATION att": r.stationAtt.toFixed(1),
      "STATION unread": r.stationUnread.toFixed(1),
      "gap att": r.gapAtt.toFixed(1),
      "gap unread": r.gapUnread.toFixed(1),
    })),
  );
  console.table([
    {
      seed: "mean",
      "PRESSURE att": bbSd(rows.map((r) => r.pressureAtt)),
      "PRESSURE unread": bbSd(rows.map((r) => r.pressureUnread)),
      "STATION att": bbSd(rows.map((r) => r.stationAtt)),
      "STATION unread": bbSd(rows.map((r) => r.stationUnread)),
      "gap att": bbSd(rows.map((r) => r.gapAtt)),
      "gap unread": bbSd(rows.map((r) => r.gapUnread)),
    },
  ]);

  console.log(`${rungName}: PRESSURE's flop, turn and river bets, attentive room, summed over ${seeds} seeds`);
  console.table(
    STREETS.map((street) => {
      const t = totals[street];
      return {
        street,
        bets: t.bets,
        folds: t.folds,
        "folds/bets": pct(share(t.folds, t.bets)),
        "folded better": pct(share(t.foldedBetter, t.uncalled)),
        "folds ahead of odds": pct(share(t.foldsAhead, t.folds)),
        "folds for the rest": pct(share(t.foldsForRest, t.folds)),
      };
    }),
  );
}

console.log(`\nwall clock: ${process.uptime().toFixed(0)}s`);
