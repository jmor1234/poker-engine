import { chen, decide, randomAction, strength } from "../src/bots/decide";
import { parseCards } from "../src/cards";
import { type Profile, validateProfile } from "../src/bots/profile";
import { apply } from "../src/reducer";
import { seededRng } from "../src/rng";
import { isLegal } from "../src/rules";
import { playerView } from "../src/view";
import type { HandState } from "../src/types";
import { play, start } from "./helpers";

const holes = ["Ah Kh", "Qc Qd", "7s 2c"];

/** The five regulars from docs/bots-design.md. They move to src/bots/cast.ts with the next commit. */
const CAST: Profile[] = [
  { id: "mel", looseness: 0.1, aggression: 0.3, bluff: 0, stickiness: 0.2, pace: 0.35 },
  { id: "doyle", looseness: 0.3, aggression: 0.8, bluff: 0.1, stickiness: 0.4, pace: 0.45 },
  { id: "rita", looseness: 0.45, aggression: 0.5, bluff: 0.08, stickiness: 0.5, pace: 0.6 },
  { id: "sam", looseness: 0.7, aggression: 0.15, bluff: 0.03, stickiness: 0.9, pace: 0.15 },
  { id: "yuki", looseness: 0.85, aggression: 0.85, bluff: 0.25, stickiness: 0.4, pace: 0.2 },
].map(validateProfile);
const [mel, , , sam, yuki] = CAST as [Profile, Profile, Profile, Profile, Profile];

/** Every regular's action in a spot, with a fixed seed. */
const everyone = (state: HandState, seat = 0) =>
  CAST.map((p) => decide(p, playerView(state, seat), seededRng(7)).action.type);

test("the view hides the deck and other players' cards", () => {
  const s = start([1000, 1000, 1000], holes);
  const v = playerView(s, s.toAct);
  expect(v).not.toHaveProperty("deck");
  expect(v.seats.every((seat) => !("holeCards" in seat))).toBe(true);
  expect(v.holeCards).toEqual(s.seats[0]!.holeCards);
  expect(v.pot).toBe(150);
});

test("view is only available for the seat to act", () => {
  const s = start([1000, 1000, 1000], holes);
  expect(() => playerView(s, 1)).toThrow();
});

test("chen scores match the published formula", () => {
  const score = (hand: string) => {
    const [a, b] = parseCards(hand) as [number, number];
    return chen(a, b);
  };
  // pairs: twice the high card value, minimum five
  expect(score("Ah Ad")).toBe(20);
  expect(score("Kh Kd")).toBe(16);
  expect(score("Qh Qd")).toBe(14);
  expect(score("Jh Jd")).toBe(12);
  expect(score("Th Td")).toBe(10);
  expect(score("7h 7d")).toBe(7);
  expect(score("2h 2d")).toBe(5);
  // suited adds two, gaps subtract, a 0 or 1 gap under a queen adds one
  expect(score("Ah Kh")).toBe(12);
  expect(score("Ah Kd")).toBe(10);
  expect(score("Ah Qh")).toBe(11);
  expect(score("Ah Qd")).toBe(9);
  expect(score("Kh Qd")).toBe(8);
  expect(score("Jh Th")).toBe(9);
  expect(score("Jh Td")).toBe(7);
  expect(score("Th 9h")).toBe(8);
  expect(score("8h 7h")).toBe(7);
  expect(score("7h 6h")).toBe(7);
  expect(score("5h 4h")).toBe(6);
  expect(score("3h 2h")).toBe(5);
  expect(score("Ah 2d")).toBe(5);
  // rounded half up, so the worst hand in hold'em is minus one
  expect(score("7h 2d")).toBe(-1);
});

test("preflop strength is chen over twenty, floored at zero", () => {
  const at = (hand: string) => strength(playerView(start([15_000, 15_000, 15_000], ["Ah Kh", hand, "Qc Jd"], "", 1), 1));
  expect(at("As Ad")).toBeCloseTo(1);
  expect(at("Ks Kd")).toBeCloseTo(0.8);
  expect(at("Qs Qd")).toBeCloseTo(0.7);
  expect(at("Ac Kc")).toBeCloseTo(0.6);
  expect(at("7s 2d")).toBe(0);
});

test("junk facing a three-bet is folded by everyone", () => {
  const s = play(start([15_000, 15_000, 15_000], ["7s 2c", "Ah Kh", "Qc Qd"], "", 1), "r300", "r900");
  expect(everyone(s)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

test("eights facing a 150 big blind shove are folded by everyone", () => {
  const s = play(start([15_000, 15_000, 15_000], ["8s 8d", "Ah Kh", "Qc Qd"], "", 1), "r15000", "f");
  expect(everyone(s)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

test("Mel folds king high to a pot-sized flop bet", () => {
  const s = play(start([15_000, 15_000, 15_000], ["Kh 4c", "Ah Qh", "Qc Qd"], "9s 6d 2h", 1), "c", "c", "x", "b300");
  expect(strength(playerView(s, 0))).toBeCloseTo(0.15);
  expect(decide(mel, playerView(s, 0), seededRng(7)).action.type).toBe("fold");
});

test("bottom pair facing a flop shove is folded by everyone, Sam included", () => {
  const s = play(start([15_000, 15_000, 15_000], ["2c 3d", "Ah Qh", "Qc Qd"], "9s 6d 2h", 1), "c", "c", "x", "b14900");
  expect(everyone(s)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

test("aces and kings facing a four-bet are never folded", () => {
  const four = (hand: string) =>
    play(start([15_000, 15_000, 15_000, 15_000], ["Ts 9s", "8s 7s", hand, "Jc Jd"]), "r300", "r900", "r2700");
  expect(everyone(four("Ah Ad"), 2)).not.toContain("fold");
  expect(everyone(four("Kh Kd"), 2)).not.toContain("fold");
});

test("an overpair facing a fifth-pot flop bet is never folded", () => {
  const s = play(start([15_000, 15_000, 15_000], ["Qc Qd", "Ah Kh", "Js Td"], "9s 6d 2h", 1), "r500", "c", "c", "b300");
  expect(everyone(s)).not.toContain("fold");
});

test("a set facing a pot-sized turn shove is never folded", () => {
  const s = play(
    start([15_000, 15_000, 2_000], ["9c 9d", "Ah Kh", "Js Td"], "9s 6d 2h Kd", 1),
    "r500", "c", "c", "x", "x", "x", "b1500",
  );
  expect(strength(playerView(s, 0))).toBeCloseTo(0.82);
  expect(everyone(s)).not.toContain("fold");
});

test("a flush facing a half-pot river bet is never folded", () => {
  const s = play(
    start([15_000, 15_000, 15_000], ["Ah 4h", "Kc Qd", "Js Td"], "Kh 9h 2h 5s 7d", 1),
    "r500", "c", "c", "x", "x", "x", "x", "x", "x", "b750",
  );
  expect(strength(playerView(s, 0))).toBeCloseTo(0.92);
  expect(everyone(s)).not.toContain("fold");
});

test("Sam pays off a half-pot bet with bottom pair where Mel folds", () => {
  const s = play(start([15_000, 15_000, 15_000], ["2c 3d", "Ah Kh", "Js Td"], "9s 6d 2h", 1), "r500", "c", "c", "b750");
  expect(decide(sam, playerView(s, 0), seededRng(7)).action.type).not.toBe("fold");
  expect(decide(mel, playerView(s, 0), seededRng(7)).action.type).toBe("fold");
});

test("Yuki bluffs heads up with nothing on some seeds, Mel never does", () => {
  const s = play(start([15_000, 15_000, 15_000], ["7s 2c", "Ah Kh", "Js Td"], "9s 6d 3h", 1), "c", "f", "x");
  const v = playerView(s, 0);
  expect(v.legal.check).toBe(true);
  const bets = (p: Profile) =>
    Array.from({ length: 40 }, (_, i) => decide(p, v, seededRng(i + 1)).action.type).filter((t) => t === "bet").length;
  expect(bets(yuki)).toBeGreaterThan(0);
  expect(bets(mel)).toBe(0);
});

test("the pair boundary: an overpair calls a fifth-pot bet, a pair under the board's top card folds", () => {
  const tight = validateProfile({ id: "rock", looseness: 0, aggression: 0, bluff: 0, stickiness: 0, pace: 0 });
  const spot = (hand: string) =>
    playerView(play(start([1000, 1000, 1000], [hand, "Kh Qh", "7s 2c"], "Jh 5s 3d"), "c", "c", "x", "b100", "c"), 0);
  expect(decide(tight, spot("Ah Ad"), seededRng(1)).action.type).toBe("call");
  expect(decide(tight, spot("9c 9d"), seededRng(1)).action.type).toBe("fold");
  // and the ends of the scale, unchanged: a set continues, junk does not
  const set = playerView(play(start([1000, 1000, 1000], ["9c 9d", "Ah Kh", "7s 2c"], "9h 5s 2d"), "c", "c", "x", "b100", "c"), 0);
  expect(decide(tight, set, seededRng(1)).action.type).not.toBe("fold");
  expect(decide(tight, spot("8s 4c"), seededRng(1)).action.type).toBe("fold");
});

test("every decision is legal, sized in whole cents, and respects the preflop stack rule", () => {
  const rng = seededRng(3);
  const profiles = [
    ...CAST,
    validateProfile({ id: "rock", looseness: 0, aggression: 0, bluff: 0, stickiness: 0, pace: 0 }),
    validateProfile({ id: "maniac", looseness: 1, aggression: 1, bluff: 1, stickiness: 1, pace: 1 }),
  ];
  for (const profile of profiles) {
    for (const stacks of [[1000, 700, 300, 1000], [15_000, 15_000, 15_000, 15_000], [15_000, 15_000, 2_500, 40_000]]) {
      for (let seed = 0; seed < 20; seed++) {
        let s = start(stacks, ["Ah Kh", "Qc Qd", "7s 2c", "9c 9d"], "", seed % stacks.length);
        while (s.street !== "complete") {
          const v = playerView(s, s.toAct);
          const d = decide(profile, v, rng);
          expect(isLegal(v.legal, d.action)).toBe(true);
          expect(d.thinkMs).toBeGreaterThan(0);
          expect(Number.isInteger(d.thinkMs)).toBe(true);
          const me = v.seats[v.seat]!;

          if (d.action.type === "bet" || d.action.type === "raise") {
            const range = (d.action.type === "bet" ? v.legal.bet : v.legal.raise) as { min: number; max: number };
            expect(Number.isInteger(d.action.to)).toBe(true);
            const snapped = d.action.to % (v.bigBlind / 2) === 0;
            expect(snapped || d.action.to === range.min || d.action.to === range.max).toBe(true);
          }
          if (v.board.length === 0 && me.stack >= 20 * v.bigBlind && strength(v) < 0.78) {
            const to =
              d.action.type === "call" ? v.legal.call!.to
              : d.action.type === "bet" || d.action.type === "raise" ? d.action.to
              : me.streetCommitted;
            const after = me.handCommitted + (to - me.streetCommitted);
            expect(after).toBeLessThanOrEqual(0.4 * (me.stack + me.handCommitted));
          }
          s = apply(s, d.action, d.thinkMs);
        }
      }
    }
  }
});

test("the random driver covers every action type over many draws", () => {
  const s = play(start([1000, 1000, 1000], holes), "r300");
  const v = playerView(s, s.toAct);
  const rng = seededRng(9);
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const a = randomAction(v.legal, rng);
    expect(isLegal(v.legal, a)).toBe(true);
    seen.add(a.type === "raise" ? `raise${a.to === 500 ? "-min" : a.to === 1000 ? "-max" : "-mid"}` : a.type);
  }
  expect([...seen].sort()).toEqual(["call", "fold", "raise-max", "raise-mid", "raise-min"]);
});

test("every profile knob is validated", () => {
  const ok = { id: "b", looseness: 0.5, aggression: 0.5, bluff: 0.5, stickiness: 0.5, pace: 0.5 };
  expect(validateProfile(ok)).toBe(ok);
  for (const knob of ["looseness", "aggression", "bluff", "stickiness", "pace"] as const) {
    expect(() => validateProfile({ ...ok, [knob]: 1.2 })).toThrow(knob);
    expect(() => validateProfile({ ...ok, [knob]: -0.1 })).toThrow(knob);
    expect(() => validateProfile({ ...ok, [knob]: NaN })).toThrow(knob);
  }
});
