// The bots' evaluator against the engine's, ten times the suite's differential, plus what each costs.
// The suite runs 200,000 hands on every push; this is the one-off deep check, its result recorded in
// docs/bots-design.md. Nothing here is asserted by the suite: read the output.
//   node --experimental-strip-types scripts/evaluate-fast-check.ts [hands]
import { evaluateFast } from "../src/bots/evaluate-fast.ts";
import { CATEGORIES, evaluate } from "../src/evaluate.ts";
import { seededRng, shuffle } from "../src/rng.ts";

const hands = Number(process.argv[2] ?? 2_000_000);
const rng = seededRng(20260904);
const FULL = Array.from({ length: 52 }, (_, i) => i);

// The same four decks the suite deals from: a full one, two suits, five ranks, one suit. A full deck
// alone would leave straight flushes and quads on too few samples to call them covered. Length is
// stratified the same way too, a third each of five, six and seven, independently of the deck.
const twoSuits = () => {
  const a = rng.int(4);
  const b = (a + 1 + rng.int(3)) % 4;
  return FULL.filter((c) => (c & 3) === a || (c & 3) === b);
};
const oneSuit = () => {
  const a = rng.int(4);
  return FULL.filter((c) => (c & 3) === a);
};
const fiveRanks = () => {
  const ranks = shuffle([...Array(13).keys()], rng).slice(0, 5);
  return FULL.filter((c) => ranks.includes(c >> 2));
};

const seen = new Array<number>(9).fill(0);
const byLength = [0, 0, 0];
let mismatches = 0;
const deal: number[][][] = [[], [], []];
for (let i = 0; i < hands; i++) {
  const d = Math.floor(i / 3) % 4;
  const deck = d === 1 ? twoSuits() : d === 2 ? fiveRanks() : d === 3 ? oneSuit() : FULL;
  const length = 5 + (i % 3);
  const hand = shuffle(deck, rng).slice(0, length);
  const mine = evaluateFast(hand);
  const theirs = evaluate(hand);
  if (mine !== theirs) {
    mismatches++;
    if (mismatches <= 5) console.error(`mismatch: ${hand.join(" ")} -> ${mine} vs ${theirs}`);
  }
  seen[mine >> 20]!++;
  byLength[length - 5]!++;
  const bucket = deal[length - 5] as number[][];
  if (bucket.length < 2000) bucket.push(hand);
}

console.log(`${hands.toLocaleString()} hands, ${mismatches} mismatches`);
console.log(`  by length: ${byLength.map((n, i) => `${i + 5}: ${n.toLocaleString()}`).join(", ")}`);
for (let c = 0; c < 9; c++) console.log(`  ${(CATEGORIES[c] as string).padEnd(16)} ${(seen[c] as number).toLocaleString()}`);

function time(label: string, f: (h: readonly number[]) => number, pool: number[][], reps: number): void {
  let sink = 0;
  for (let i = 0; i < 20_000; i++) sink += f(pool[i % pool.length] as number[]);
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += f(pool[i % pool.length] as number[]);
  const seconds = (performance.now() - t0) / 1000;
  console.log(`${label}: ${((seconds / reps) * 1e6).toFixed(3)} us per call, ${Math.round(reps / seconds).toLocaleString()} evaluations per second (sink ${sink % 7})`);
}

for (let n = 5; n <= 7; n++) {
  const pool = deal[n - 5] as number[][];
  time(`evaluateFast ${n}`, evaluateFast, pool, 5_000_000);
  time(`evaluate     ${n}`, evaluate, pool, 200_000);
}
process.exit(mismatches === 0 ? 0 : 1);
