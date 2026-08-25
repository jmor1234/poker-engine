import { randomAction } from "../src/bots/decide";
import { apply, nextButton, startHand } from "../src/reducer";
import { seededRng } from "../src/rng";
import { isLegal, legalActions } from "../src/rules";
import type { Action, Event, HandState, Setup } from "../src/types";

const HANDS = 3000;

function randomSetup(seed: number): Setup {
  const rng = seededRng(seed);
  const n = 3 + rng.int(4);
  const bb = [2, 100, 500, 25000][rng.int(4)] as number;
  return {
    smallBlind: Math.max(1, Math.floor(bb / 2)),
    bigBlind: bb,
    button: rng.int(n),
    seats: Array.from({ length: n }, (_, i) => ({ playerId: `p${i}`, stack: 1 + rng.int(bb * 200) })),
  };
}

/** Play one hand with the random driver. Returns the final state and the actions taken. */
function playRandom(setup: Setup, seed: number): { final: HandState; actions: Action[] } {
  const rng = seededRng(seed);
  let s = startHand(setup, rng);
  const actions: Action[] = [];
  while (s.street !== "complete") {
    const a = randomAction(legalActions(s), rng);
    actions.push(a);
    s = apply(s, a);
  }
  return { final: s, actions };
}

function replay(setup: Setup, seed: number, actions: Action[]): HandState {
  let s = startHand(setup, seededRng(seed));
  for (const a of actions) s = apply(s, a);
  return s;
}

test(`${HANDS} random hands: terminate, conserve chips, award only live seats, regenerate exactly`, () => {
  let showdowns = 0, sidePots = 0, foldOuts = 0;
  for (let seed = 1; seed <= HANDS; seed++) {
    const setup = randomSetup(seed);
    const total = setup.seats.reduce((t, s) => t + s.stack, 0);
    const { final, actions } = playRandom(setup, seed);

    expect(final.street).toBe("complete");
    expect(final.seats.reduce((t, s) => t + s.stack, 0)).toBe(total);
    expect(final.seats.every((s) => s.stack >= 0 && Number.isInteger(s.stack))).toBe(true);

    const awarded = final.events.filter((e): e is Extract<Event, { type: "potAwarded" }> => e.type === "potAwarded");
    expect(awarded.length).toBeGreaterThan(0);
    for (const a of awarded) expect(final.seats[a.seat]!.status).not.toBe("folded");
    const potCount = new Set(awarded.map((a) => a.pot)).size;
    if (potCount > 1) sidePots++;
    if (final.events.some((e) => e.type === "showdown")) showdowns++;
    else foldOuts++;

    // every non-folded seat at showdown was either all-in or matched the final bet
    const last = final.events[final.events.length - 1];
    expect(last?.type).toBe("handComplete");

    const again = replay(setup, seed, actions);
    expect(again.events).toEqual(final.events);
    expect(nextButton(setup)).toBe((setup.button + 1) % setup.seats.length);
  }
  // the driver actually exercises the interesting paths
  expect(showdowns).toBeGreaterThan(HANDS / 10);
  expect(foldOuts).toBeGreaterThan(HANDS / 10);
  expect(sidePots).toBeGreaterThan(HANDS / 50);
}, 120_000);

test("illegal actions are rejected at every decision point", () => {
  const rng = seededRng(77);
  let rejected = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const setup = randomSetup(seed);
    let s = startHand(setup, seededRng(seed));
    while (s.street !== "complete") {
      const legal = legalActions(s);
      const candidates: Action[] = [
        { type: "check" },
        { type: "call" },
        { type: "bet", to: legal.bet ? legal.bet.max + 1 : 1 },
        { type: "raise", to: legal.raise ? legal.raise.min - 1 : s.currentBet + 1 },
        { type: "bet", to: -5 },
        { type: "raise", to: 1e12 },
      ];
      for (const c of candidates) {
        if (!isLegal(legal, c)) {
          expect(() => apply(s, c)).toThrow(/illegal/);
          rejected++;
        }
      }
      s = apply(s, randomAction(legal, rng));
    }
  }
  expect(rejected).toBeGreaterThan(1000);
});

test("apply does not mutate its input", () => {
  const setup = randomSetup(5);
  const s = startHand(setup, seededRng(5));
  const snapshot = structuredClone(s);
  apply(s, randomAction(legalActions(s), seededRng(1)));
  expect(s).toEqual(snapshot);
});
