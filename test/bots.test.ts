import { decide, randomAction } from "../src/bots/decide";
import { validateProfile } from "../src/bots/profile";
import { apply } from "../src/reducer";
import { seededRng } from "../src/rng";
import { isLegal } from "../src/rules";
import { playerView } from "../src/view";
import { play, start } from "./helpers";

const holes = ["Ah Kh", "Qc Qd", "7s 2c"];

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

test("the baseline bot always produces a legal action", () => {
  const rng = seededRng(3);
  for (const looseness of [0, 0.5, 1]) {
    for (const aggression of [0, 0.5, 1]) {
      const profile = validateProfile({ id: "t", looseness, aggression });
      let s = start([1000, 700, 300, 1000], ["Ah Kh", "Qc Qd", "7s 2c", "9c 9d"]);
      while (s.street !== "complete") {
        const v = playerView(s, s.toAct);
        const d = decide(profile, v, rng);
        expect(isLegal(v.legal, d.action)).toBe(true);
        expect(d.thinkMs).toBeGreaterThan(0);
        s = apply(s, d.action, d.thinkMs);
      }
    }
  }
});

test("the tightest bot still plays a set and folds junk facing a bet", () => {
  const tight = validateProfile({ id: "rock", looseness: 0, aggression: 0 });
  // seat0 has a set on the flop and faces a bet
  const set = play(start([1000, 1000, 1000], ["9c 9d", "Ah Kh", "7s 2c"], "9h 5s 2d"), "c", "c", "x", "b100", "c");
  expect(decide(tight, playerView(set, 0), seededRng(1)).action.type).not.toBe("fold");
  // seat0 has nothing and faces a bet
  const junk = play(start([1000, 1000, 1000], ["7s 2c", "Ah Kh", "9c 9d"], "Jh 5s 3d"), "c", "c", "x", "b100", "c");
  expect(decide(tight, playerView(junk, 0), seededRng(1)).action.type).toBe("fold");
  // the pair boundary: top pair of aces clears the tightest threshold, a pair of nines does not
  const aces = play(start([1000, 1000, 1000], ["Ah Ad", "Kh Qh", "7s 2c"], "Jh 5s 3d"), "c", "c", "x", "b100", "c");
  expect(decide(tight, playerView(aces, 0), seededRng(1)).action.type).toBe("call");
  const nines = play(start([1000, 1000, 1000], ["9c 9d", "Kh Qh", "7s 2c"], "Jh 5s 3d"), "c", "c", "x", "b100", "c");
  expect(decide(tight, playerView(nines, 0), seededRng(1)).action.type).toBe("fold");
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

test("profiles are validated", () => {
  expect(() => validateProfile({ id: "bad", looseness: 1.2, aggression: 0 })).toThrow();
});
