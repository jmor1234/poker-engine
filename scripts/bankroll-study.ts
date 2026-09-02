// Bankroll trajectory: a solid hero starts on the welcome gift, sits at the Kitchen Table and plays
// until the bankroll is big enough to move up or small enough to be gone. Stacks carry between hands,
// which is the whole point, so this drives the reducer directly rather than the harness. It stays its
// own loop even now the harness carries stacks too: this models the hero's bankroll, leaving the table
// and sitting back down, which the harness deliberately does not. Plain reducer calls: the table layer
// is not involved.
//   node --experimental-strip-types scripts/bankroll-study.ts [runs] [hands] [target cents]
import { castFor } from "../src/bots/cast.ts";
import { decide } from "../src/bots/decide.ts";
import { afterHand, inMood, type Mood } from "../src/bots/mood.ts";
import type { Profile } from "../src/bots/profile.ts";
import { apply, startHand } from "../src/reducer.ts";
import { seededRng } from "../src/rng.ts";
import { playerView } from "../src/view.ts";

const SMALL_BLIND = 50;
const BIG_BLIND = 100;
/** The welcome gift. */
const START_BANKROLL = 50_000;
const BUY_IN = 150 * BIG_BLIND;
/** Bots go back to the table maximum when they bust, the way the table layer refills them. */
const BOT_STACK = 150 * BIG_BLIND;
/** Leave the table below this, or once the stack has grown to that. */
const LEAVE_BELOW = 20 * BIG_BLIND;
const LEAVE_ABOVE = 300 * BIG_BLIND;
/** A Kitchen minimum buy-in: below this there is no sitting down again. */
const BUST = 60 * BIG_BLIND;

const runs = Number(process.argv[2] ?? 200);
const maxHands = Number(process.argv[3] ?? 2_000);
const target = Number(process.argv[4] ?? 30_000);
if (![runs, maxHands, target].every((n) => Number.isFinite(n) && n > 0)) {
  console.error("node --experimental-strip-types scripts/bankroll-study.ts [runs] [hands] [target cents]");
  process.exit(1);
}

const HERO: Profile = { id: "hero", looseness: 0.4, aggression: 0.7, bluff: 0.1, stickiness: 0.2, pace: 0, position: 1, tilt: 0 };
const PROFILES: readonly Profile[] = [HERO, ...castFor("kitchen")];

interface Run {
  /** Hands played when bankroll plus stack first reached the target; undefined if it never did. */
  reachedAt: number | undefined;
  busted: boolean;
  final: number;
  hands: number;
}

/** One bankroll from the welcome gift, played until the hand budget runs out or the money does. */
function trajectory(seed: number): Run {
  const deal = seededRng(seed);
  const brain = seededRng(seed + 0x9e3779b9);
  const n = PROFILES.length;
  let moods: Mood[] = new Array<Mood>(n).fill(0);
  let bankroll = START_BANKROLL;
  let stacks = PROFILES.map(() => 0);
  let button = 0;
  let reachedAt: number | undefined;
  let busted = false;
  let hands = 0;

  const total = () => bankroll + (stacks[0] as number);
  const check = () => {
    if (total() < BUST) busted = true;
    if (reachedAt === undefined && total() >= target) reachedAt = hands;
  };
  check();

  for (; hands < maxHands; hands++) {
    const hero = stacks[0] as number;
    if (hero < LEAVE_BELOW || hero >= LEAVE_ABOVE) {
      // cash out and sit back down; a bankroll that cannot cover a minimum buy-in ends the run
      bankroll += hero;
      stacks[0] = 0;
      const buyIn = Math.min(BUY_IN, bankroll);
      if (buyIn < BUST) {
        check();
        break;
      }
      bankroll -= buyIn;
      stacks[0] = buyIn;
    }
    stacks = stacks.map((s, i) => (i !== 0 && s === 0 ? BOT_STACK : s));

    const hot = PROFILES.map((p, i) => inMood(p, moods[i] ?? 0));
    let s = startHand(
      { smallBlind: SMALL_BLIND, bigBlind: BIG_BLIND, button, seats: PROFILES.map((p, i) => ({ playerId: p.id, stack: stacks[i] as number })) },
      deal,
    );
    while (s.street !== "complete") {
      const d = decide(hot[s.toAct] as Profile, playerView(s, s.toAct), brain);
      s = apply(s, d.action, d.thinkMs);
    }
    moods = afterHand(PROFILES, moods, s);
    stacks = s.seats.map((seat) => seat.stack);
    button = (button + 1) % n;
    check();
  }

  return { reachedAt, busted, final: total(), hands };
}

const results: Run[] = [];
for (let seed = 1; seed <= runs; seed++) results.push(trajectory(seed));

const reachedTimes = results.flatMap((r) => (r.reachedAt === undefined ? [] : [r.reachedAt]));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function median(xs: readonly number[]): number | undefined {
  if (xs.length === 0) return undefined;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return sorted.length % 2 ? (sorted[Math.floor(mid)] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const medianReach = median(reachedTimes);
const medianFinal = median(results.map((r) => r.final)) ?? 0;

console.log(`bankroll study: ${runs} runs, up to ${maxHands} hands each, start ${dollars(START_BANKROLL)} at the Kitchen Table`);
console.log(`buy in ${dollars(BUY_IN)}, leave below ${dollars(LEAVE_BELOW)} or at ${dollars(LEAVE_ABOVE)}, target ${dollars(target)}, bust below ${dollars(BUST)}\n`);
console.table([
  { measure: `reached ${dollars(target)}`, value: pct(reachedTimes.length / results.length) },
  { measure: "median hands to reach", value: medianReach === undefined ? "n/a" : String(medianReach) },
  { measure: `busted below ${dollars(BUST)}`, value: pct(results.filter((r) => r.busted).length / results.length) },
  { measure: "median hands played", value: String(median(results.map((r) => r.hands)) ?? 0) },
  { measure: "median final bankroll", value: dollars(medianFinal) },
]);
