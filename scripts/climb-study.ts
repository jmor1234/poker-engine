// The climb: a hero starts on the welcome gift and plays the ladder the way the lobby allows it,
// sitting where the roll affords, riding the stack, re-buying from the roll when short, moving up
// the moment the roll covers the next rung with a margin and down when a short stack cannot re-buy
// where it sits, until the money is gone or the hands run out. This is the product loop, so it reports a distribution of outcomes and not a BB/100.
// Stacks carry between hands, so this drives the reducer directly rather than the harness; every
// rung plays at its own real blinds against its own cast.
// The margin is the roll a rung asks for as a multiple of its maximum buy-in. The Kitchen maximum is
// $150 and Back Room's is $300, so margin 1 seats the $500 gift at Back Room, which is the lobby's
// own permission, and margin 2 keeps it at the Kitchen until $600, which is a careful player.
// The daily bonus is off by default, so the read is whether play alone climbs. With hands per day
// set, the roll gains the bonus every that many hands and a roll that cannot sit waits for it: the
// busted row then counts rolls that had to wait at least once, and ended here means waiting at the end.
//   node --experimental-strip-types scripts/climb-study.ts [profile] [runs] [hands] [margin] [hands per day]
import { DAILY_BONUS, WELCOME_GIFT } from "../src/account.ts";
import { seatedAt } from "../src/bots/cast.ts";
import { decide } from "../src/bots/decide.ts";
import { afterHand, COLD, inMood, type Mood } from "../src/bots/mood.ts";
import type { Profile } from "../src/bots/profile.ts";
import { observe, type Reads } from "../src/bots/reads.ts";
import { buyInRange, LADDER, type TableConfig } from "../src/ladder.ts";
import { apply, startHand } from "../src/reducer.ts";
import { seededRng } from "../src/rng.ts";
import type { Cents } from "../src/types.ts";
import { playerView } from "../src/view.ts";

/** Stand up below this many big blinds; a deep stack is never cashed out except to move up. */
const LEAVE_BELOW = 20;

const HEROES: Readonly<Record<string, Profile>> = {
  solid: { id: "hero", looseness: 0.4, aggression: 0.7, bluff: 0.1, stickiness: 0.2, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 },
  loose: { id: "hero", looseness: 0.55, aggression: 0.7, bluff: 0.1, stickiness: 0.2, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 },
  sticky: { id: "hero", looseness: 0.4, aggression: 0.7, bluff: 0.1, stickiness: 0.4, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 },
};

const name = process.argv[2] ?? "solid";
const runs = Number(process.argv[3] ?? 100);
const maxHands = Number(process.argv[4] ?? 20_000);
const margin = Number(process.argv[5] ?? 2);
const handsPerDay = Number(process.argv[6] ?? 0);
const heroFor = HEROES[name];
if (!heroFor || ![runs, maxHands].every((n) => Number.isFinite(n) && n > 0) || !(Number.isFinite(margin) && margin >= 1) || !(Number.isInteger(handsPerDay) && handsPerDay >= 0)) {
  console.error("node --experimental-strip-types scripts/climb-study.ts [profile] [runs] [hands] [margin] [hands per day]");
  console.error(`profile is one of ${Object.keys(HEROES).join(", ")}; runs and hands are positive; margin is at least 1; hands per day is 0 for no bonus`);
  process.exit(1);
}

const HERO = heroFor as Profile;
/** A sitting the lobby forbids does not exist here: below a rung's minimum there is no seat. */
const MIN_SIT = buyInRange(LADDER[0] as TableConfig).min;
const CHECKPOINTS = [...new Set([2_000, 5_000, 10_000, maxHands])].filter((h) => h <= maxHands).sort((a, b) => a - b);

/** The highest rung this much money can sit at with the margin, the Kitchen if only its minimum is covered. */
function rungFor(total: Cents): number | undefined {
  for (let i = LADDER.length - 1; i >= 0; i--) {
    if (total >= margin * buyInRange(LADDER[i] as TableConfig).max) return i;
  }
  return total >= MIN_SIT ? 0 : undefined;
}

interface Run {
  /** Hands played when the run first sat at each rung; undefined for a rung it never reached. */
  firstSat: (number | undefined)[];
  /** Hands played when the roll first could not sit anywhere; undefined if it always could. */
  bustedAt: number | undefined;
  /** Times the roll could not sit anywhere. Without a bonus the first is the end of the run. */
  busts: number;
  /** The rung the run was sitting at when it ended, or undefined if it ended without a seat. */
  endedAt: number | undefined;
  final: Cents;
  hands: number;
}

/** One roll from the welcome gift, played up the ladder until the hand budget runs out or the money does. */
function climb(seed: number): Run {
  const deal = seededRng(seed);
  const brain = seededRng(seed + 0x9e3779b9);
  const firstSat: (number | undefined)[] = LADDER.map(() => undefined);
  let bankroll: Cents = WELCOME_GIFT;
  let bustedAt: number | undefined;
  let busts = 0;
  let hands = 0;

  let rung = rungFor(bankroll) as number;
  let table = LADDER[rung] as TableConfig;
  let profiles: readonly Profile[] = [HERO, ...seatedAt(table.id, `seed-${seed}`)];
  let moods: Mood[] = profiles.map(() => COLD);
  // reads belong to the sitting: a new room is new people, so they start again with the moods
  let reads: Reads = {};
  let stacks: Cents[] = profiles.map(() => 0);
  let button = 0;
  let buyIn = Math.min(buyInRange(table).max, bankroll);
  bankroll -= buyIn;
  stacks[0] = buyIn;
  firstSat[rung] = 0;

  for (; hands < maxHands; hands++) {
    if (handsPerDay > 0 && hands > 0 && hands % handsPerDay === 0) bankroll += DAILY_BONUS;
    const stack = stacks[0] as number;
    if (stack < LEAVE_BELOW * table.bigBlind || (rungFor(bankroll + stack) as number) > rung) {
      // cash out and sit back down, at whatever rung the roll now affords
      bankroll += stack;
      stacks[0] = 0;
      let next = rungFor(bankroll);
      if (next === undefined) {
        busts++;
        bustedAt ??= hands;
        if (handsPerDay === 0) break;
        // sit out until the bonus covers a Kitchen seat; a day that passes while waiting still counts
        while (next === undefined && hands < maxHands) {
          hands += handsPerDay - (hands % handsPerDay);
          bankroll += DAILY_BONUS;
          next = rungFor(bankroll);
        }
        if (next === undefined) break;
      }
      if (next !== rung) {
        rung = next;
        table = LADDER[rung] as TableConfig;
        profiles = [HERO, ...seatedAt(table.id, `seed-${seed}`)];
        moods = profiles.map(() => COLD);
        reads = {};
        stacks = profiles.map(() => buyInRange(table).max);
        stacks[0] = 0;
        button = 0;
      }
      buyIn = Math.min(buyInRange(table).max, bankroll);
      bankroll -= buyIn;
      stacks[0] = buyIn;
      if (firstSat[rung] === undefined) firstSat[rung] = hands;
    }
    stacks = stacks.map((s, i) => (i !== 0 && s === 0 ? buyInRange(table).max : s));

    const hot = profiles.map((p, i) => inMood(p, moods[i] ?? COLD));
    let s = startHand(
      {
        smallBlind: table.smallBlind,
        bigBlind: table.bigBlind,
        button,
        seats: profiles.map((p, i) => ({ playerId: p.id, stack: stacks[i] as number })),
      },
      deal,
    );
    while (s.street !== "complete") {
      const d = decide(hot[s.toAct] as Profile, playerView(s, s.toAct), brain, reads);
      s = apply(s, d.action, d.thinkMs);
    }
    moods = afterHand(profiles, moods, s, brain);
    reads = observe(reads, s);
    stacks = s.seats.map((seat) => seat.stack);
    button = (button + 1) % profiles.length;
  }

  const seated = hands >= maxHands && rungFor(bankroll + (stacks[0] as number)) !== undefined && (stacks[0] as number) > 0;
  return { firstSat, bustedAt, busts, endedAt: seated ? rung : undefined, final: bankroll + (stacks[0] as number), hands: Math.min(hands, maxHands) };
}

const started = Date.now();
const results: Run[] = [];
for (let seed = 1; seed <= runs; seed++) results.push(climb(seed));
const elapsed = (Date.now() - started) / 1000;

const pct = (n: number) => `${((n / results.length) * 100).toFixed(1)}%`;
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return sorted.length % 2 ? (sorted[Math.floor(mid)] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** A run has reached this rung by hand h if it had sat at it, or anywhere above it, by then. */
const reachedBy = (r: Run, rung: number, h: number) => r.firstSat.some((at, i) => i >= rung && at !== undefined && at <= h);

const bonus = handsPerDay > 0 ? `, ${dollars(DAILY_BONUS)} every ${handsPerDay} hands` : ", no daily bonus";
console.log(`climb study: ${name} hero, ${runs} runs, up to ${maxHands} hands each, margin ${margin}, start ${dollars(WELCOME_GIFT)}${bonus}`);
for (const [i, t] of LADDER.entries()) {
  const gate = dollars(margin * buyInRange(t).max);
  const kitchen = i === 0 ? `, or ${dollars(MIN_SIT)} when nothing else is affordable` : "";
  console.log(`  ${t.name}: blinds ${dollars(t.smallBlind)}/${dollars(t.bigBlind)}, sits on ${gate}${kitchen}`);
}
console.log();

const row = (label: string, hit: (r: Run, h: number) => boolean, ended: (r: Run) => boolean) => ({
  rung: label,
  ...Object.fromEntries(CHECKPOINTS.map((h) => [`reached by ${h}`, pct(results.filter((r) => hit(r, h)).length)])),
  "ended here": pct(results.filter(ended).length),
});

console.table([
  ...LADDER.map((t, i) =>
    row(
      t.name,
      (r, h) => reachedBy(r, i, h),
      (r) => r.endedAt === i,
    ),
  ),
  row(
    "busted",
    (r, h) => r.bustedAt !== undefined && r.bustedAt <= h,
    (r) => r.endedAt === undefined,
  ),
]);

console.log(`median final bankroll ${dollars(median(results.map((r) => r.final)))}, median busts ${median(results.map((r) => r.busts))}`);
console.log(`${results.reduce((sum, r) => sum + r.hands, 0)} hands played in ${elapsed.toFixed(1)}s`);
