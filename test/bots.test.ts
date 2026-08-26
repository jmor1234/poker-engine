import { CAST, type CastMember } from "../src/bots/cast";
import { chen, decide, randomAction, strength } from "../src/bots/decide";
import { parseCards } from "../src/cards";
import { type Profile, validateProfile } from "../src/bots/profile";
import { apply } from "../src/reducer";
import { seededRng } from "../src/rng";
import { isLegal } from "../src/rules";
import { playerView } from "../src/view";
import type { HandState, PlayerView } from "../src/types";
import { play, start } from "./helpers";

const holes = ["Ah Kh", "Qc Qd", "7s 2c"];

const [mel, , , sam, yuki] = CAST as [CastMember, CastMember, CastMember, CastMember, CastMember];

/** Seat 0 on the flop, or on the river after checks around, facing `bet` from the seat left of the button. */
const flopped = (hole: string, board: string, others: string[] = ["Ah Kh", "Qc Jd"], bet = "b300") =>
  play(start([15_000, 15_000, 15_000], [hole, others[0] as string, others[1] as string], board, 1), "c", "c", "x", bet);

const rivered = (hole: string, board: string, others: string[] = ["Ah Kh", "Qc Jd"], bet = "b300") =>
  play(
    start([15_000, 15_000, 15_000], [hole, others[0] as string, others[1] as string], board, 1),
    "c", "c", "x", "x", "x", "x", "x", "x", "x", bet,
  );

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

const preflop = (hand: string) => strength(playerView(start([15_000, 15_000, 15_000], ["Ah Kh", hand, "Qc Jd"], "", 1), 1));

test("preflop strength is chen over twenty, floored at zero, with a tie-break inside the point", () => {
  expect(preflop("As Ad")).toBeCloseTo(1, 2);
  expect(preflop("Ks Kd")).toBeCloseTo(0.8, 2);
  expect(preflop("Qs Qd")).toBeCloseTo(0.7, 2);
  expect(preflop("Ac Kc")).toBeCloseTo(0.6, 2);
  expect(preflop("7s 2d")).toBe(0);
  // K-Qo and T-9s are both eight Chen points; the higher low card breaks the tie, inside one point
  expect(preflop("Ks Qd")).toBeGreaterThan(preflop("Ts 9s"));
  expect(preflop("Ks Qd")).toBeLessThan(preflop("Js Ts"));
  // suited breaks a tie the other way when the low cards match
  expect(preflop("9s 8s")).toBeGreaterThan(preflop("Ts 8d"));
});

test("strength comes from the hole cards: what the board holds by itself is worth high card", () => {
  const on = (hole: string, board: string, others: string[] = ["Ah Kh", "Qc Jd"]) =>
    strength(playerView(flopped(hole, board, others), 0));
  expect(on("7s 2c", "8s 8d 3h")).toBeCloseTo(0.15);
  expect(on("8c 2d", "8s 8h 3c")).toBeCloseTo(0.82);
  expect(on("Ac Kc", "Kd 8s 5h", ["7h 2d", "Qc Jd"])).toBeCloseTo(0.7);
  expect(on("7s 2c", "Qs Qd Qh", ["Ah Kh", "9c 8d"])).toBeCloseTo(0.15);
  // one hole card in a two-pair board is graded as the pair it made, alone
  expect(on("Ac 8d", "8s 3h 3c", ["Kh Qh", "Jc Td"])).toBeCloseTo(0.7);
  // and on the river, a board that beats the hand outright is worth nothing at all
  expect(strength(playerView(rivered("2c 3d", "9s 8d 7h 6c 5s"), 0))).toBeCloseTo(0.15);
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

test("junk on a paired board folds to a bet for everyone, and a set on it does not", () => {
  const spot = (hole: string) =>
    play(start([15_000, 15_000, 15_000], [hole, "Ah Kh", "Qc Jd"], "8s 8d 3h", 1), "c", "c", "x", "b300");
  expect(everyone(spot("7s 2c"))).toEqual(["fold", "fold", "fold", "fold", "fold"]);
  expect(everyone(spot("8c 2d"))).not.toContain("fold");
});

test("a board straight nobody improved on folds to a river bet for everyone", () => {
  expect(everyone(rivered("2c 3d", "9s 8d 7h 6c 5s", ["Ah Kh", "Qc Jd"], "b300"))).toEqual([
    "fold", "fold", "fold", "fold", "fold",
  ]);
});

test("aces full facing a shove for the effective stack is called by everyone", () => {
  const s = play(start([15_000, 15_000, 15_000], ["Ac Ad", "Qc Qh", "Jc Jd"], "As Kd Kh", 1), "c", "c", "x", "b14900");
  expect(strength(playerView(s, 0))).toBeCloseTo(0.97);
  expect(everyone(s)).not.toContain("fold");
});

test("stickiness decides a big price on a medium hand", () => {
  const s = play(start([15_000, 15_000, 15_000], ["6c 5d", "Ah Kh", "Qc Jd"], "9s 6d 2h", 1), "c", "c", "x", "b1500");
  const v = playerView(s, 0);
  expect(strength(v)).toBeCloseTo(0.53, 2);
  const at = (stickiness: number) =>
    decide(
      validateProfile({ id: `stick-${stickiness}`, looseness: 0.15, aggression: 0, bluff: 0, stickiness, pace: 0 }),
      v,
      seededRng(7),
    ).action.type;
  expect(at(0.1)).toBe("fold");
  expect(at(0.9)).toBe("call");
});

test("pace decides how long a bot takes, and tanks only when the decision is close", () => {
  const view = (hole: string) =>
    playerView(play(start([15_000, 15_000, 15_000], [hole, "Ah Kh", "Qc Jd"], "9s 6d 2h", 1), "c", "c", "x", "b1500"), 0);
  const close = view("6c 5d");
  const clear = view("Kc 4d");
  const paced = (pace: number) =>
    validateProfile({ id: `pace-${pace}`, looseness: 0.15, aggression: 0, bluff: 0, stickiness: 0.9, pace });
  const times = (pace: number, v: PlayerView) =>
    Array.from({ length: 50 }, (_, i) => decide(paced(pace), v, seededRng(i + 1)).thinkMs);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);

  expect(mean(times(1, close))).toBeGreaterThan(mean(times(0, close)));
  expect(mean(times(1, clear))).toBeGreaterThan(mean(times(0, clear)));
  expect(spread(times(1, close))).toBeGreaterThan(spread(times(1, clear)));
});

test("sizes are the ones a person picks: three blinds, five into two limpers, three times the open, two thirds of the pot", () => {
  const maniac = validateProfile({ id: "maniac", looseness: 1, aggression: 1, bluff: 0, stickiness: 1, pace: 0 });
  const raise = (s: HandState) => decide(maniac, playerView(s, s.toAct), seededRng(7)).action;

  const open = start([15_000, 15_000, 15_000], ["As Ad", "Kh Qh", "7s 2c"]);
  expect(raise(open)).toEqual({ type: "raise", to: 300 });

  const limped = play(start(new Array(5).fill(15_000), ["As Ad", "Kh Qh", "7s 2c", "9c 8c", "4d 4s"]), "c", "c");
  expect(raise(limped)).toEqual({ type: "raise", to: 500 });

  const threeBet = play(start(new Array(4).fill(15_000), ["As Ad", "Kh Qh", "7s 2c", "9c 8c"]), "r300");
  expect(raise(threeBet)).toEqual({ type: "raise", to: 900 });

  const flop = play(start([15_000, 15_000, 15_000], ["Kh Qd", "Ah Kc", "9c 2c"], "9s 9h 4d", 1), "r300", "c", "f");
  expect(playerView(flop, flop.toAct).pot).toBe(700);
  expect(raise(flop)).toEqual({ type: "bet", to: 450 });
});

test("nobody bluffs into four other players, and nobody bluffs preflop", () => {
  const holes = ["Ah Kh", "7s 2c", "7d 2h", "Jc Td", "5h 4h", "Qs Jh"];
  const limped = play(start(new Array(6).fill(15_000), holes, "9d 8s 5c"), "c", "c", "c", "c", "c", "x");
  const flop = playerView(limped, limped.toAct);
  expect(flop.seat).toBe(1);
  expect(flop.legal.check).toBe(true);
  expect(strength(flop)).toBeCloseTo(0.15);

  const preflopView = playerView(play(start(new Array(6).fill(15_000), holes), "c", "c", "c", "c", "c"), 2);
  expect(preflopView.legal.check).toBe(true);

  for (const p of CAST) {
    for (let seed = 1; seed <= 50; seed++) {
      expect(decide(p, flop, seededRng(seed)).action.type).toBe("check");
      expect(decide(p, preflopView, seededRng(seed)).action.type).toBe("check");
    }
  }
});

test("every decision is legal, sized in whole cents, and respects the stack cap", () => {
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
          const starting = me.stack + me.handCommitted;
          const cap = 0.4 * starting;
          const owed = v.legal.call ? v.legal.call.to - me.streetCommitted : 0;
          const price = owed > 0 ? owed / (v.pot + owed) : 0;
          const excused =
            strength(v) >= (v.board.length === 0 ? 0.65 : 0.75) ||
            starting < 20 * v.bigBlind ||
            me.handCommitted >= cap ||
            (d.action.type === "call" && price <= 0.15);
          if (!excused) {
            const to =
              d.action.type === "call" ? v.legal.call!.to
              : d.action.type === "bet" || d.action.type === "raise" ? d.action.to
              : me.streetCommitted;
            expect(me.handCommitted + (to - me.streetCommitted)).toBeLessThanOrEqual(cap);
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

test("the cast is the five regulars, with ids that are persisted identity", () => {
  expect(CAST.map((m) => m.id)).toEqual(["bot-mel", "bot-doyle", "bot-rita", "bot-sam", "bot-yuki"]);
  expect(CAST.map((m) => m.name)).toEqual(["Mel", "Doyle", "Rita", "Sam", "Yuki"]);
  expect(CAST.every((m) => m.blurb.length > 0)).toBe(true);
  expect(CAST.map((m) => m.looseness)).toEqual([...CAST.map((m) => m.looseness)].sort((a, b) => a - b));
});
