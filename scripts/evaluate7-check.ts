// The bots' evaluator against the engine's, ten times the suite's differential, plus what each costs.
// The suite runs 200,000 hands on every push; this is the one-off deep check, its result recorded in
// docs/bots-design.md. Nothing here is asserted by the suite: read the output.
//   node --experimental-strip-types scripts/evaluate7-check.ts [hands]
import { evaluate7 } from "../src/bots/evaluate7.ts";
import { CATEGORIES, evaluate } from "../src/evaluate.ts";
import { seededRng, shuffle } from "../src/rng.ts";

const hands = Number(process.argv[2] ?? 2_000_000);
const rng = seededRng(20260904);
const FULL = Array.from({ length: 52 }, (_, i) => i);

// The same three decks the suite deals from: a full one, two suits, five ranks. A full deck alone
// would leave straight flushes and quads on too few samples to call them covered.
const twoSuits = () => {
  const a = rng.int(4);
  const b = (a + 1 + rng.int(3)) % 4;
  return FULL.filter((c) => (c & 3) === a || (c & 3) === b);
};
const fiveRanks = () => {
  const ranks = shuffle([...Array(13).keys()], rng).slice(0, 5);
  return FULL.filter((c) => ranks.includes(c >> 2));
};

const seen = new Array<number>(9).fill(0);
let mismatches = 0;
const deal: number[][] = [];
for (let i = 0; i < hands; i++) {
  const deck = i % 3 === 1 ? twoSuits() : i % 3 === 2 ? fiveRanks() : FULL;
  const hand = shuffle(deck, rng).slice(0, 7);
  const mine = evaluate7(hand);
  const theirs = evaluate(hand);
  if (mine !== theirs) {
    mismatches++;
    if (mismatches <= 5) console.error(`mismatch: ${hand.join(" ")} -> ${mine} vs ${theirs}`);
  }
  seen[mine >> 20]!++;
  if (deal.length < 2000) deal.push(hand);
}

console.log(`${hands.toLocaleString()} hands, ${mismatches} mismatches`);
for (let c = 0; c < 9; c++) console.log(`  ${(CATEGORIES[c] as string).padEnd(16)} ${(seen[c] as number).toLocaleString()}`);

function time(label: string, f: (h: readonly number[]) => number, reps: number): void {
  let sink = 0;
  for (let i = 0; i < 20_000; i++) sink += f(deal[i % deal.length] as number[]);
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += f(deal[i % deal.length] as number[]);
  const seconds = (performance.now() - t0) / 1000;
  console.log(`${label}: ${((seconds / reps) * 1e6).toFixed(3)} us per call, ${Math.round(reps / seconds).toLocaleString()} evaluations per second (sink ${sink % 7})`);
}

time("evaluate7", evaluate7, 5_000_000);
time("evaluate  ", evaluate, 200_000);
process.exit(mismatches === 0 ? 0 : 1);
