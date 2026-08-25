import { parseCards } from "../src/cards";
import { category, evaluate, evaluate5 } from "../src/evaluate";

const ev = (s: string) => evaluate(parseCards(s));
const cat = (s: string) => category(ev(s));

test("each category is recognised", () => {
  expect(cat("As Ks Qs Js Ts")).toBe("straight flush");
  expect(cat("5d 4d 3d 2d Ad")).toBe("straight flush");
  expect(cat("9c 9d 9h 9s 2c")).toBe("four of a kind");
  expect(cat("9c 9d 9h 2s 2c")).toBe("full house");
  expect(cat("Kh 9h 7h 4h 2h")).toBe("flush");
  expect(cat("9c 8d 7h 6s 5c")).toBe("straight");
  expect(cat("5c 4d 3h 2s Ac")).toBe("straight");
  expect(cat("9c 9d 9h 6s 5c")).toBe("three of a kind");
  expect(cat("9c 9d 6h 6s 5c")).toBe("two pair");
  expect(cat("9c 9d 7h 6s 5c")).toBe("pair");
  expect(cat("Kc 9d 7h 6s 5c")).toBe("high card");
});

test("category order", () => {
  const order = [
    "Kc 9d 7h 6s 5c",
    "9c 9d 7h 6s 5c",
    "9c 9d 6h 6s 5c",
    "9c 9d 9h 6s 5c",
    "9c 8d 7h 6s 5c",
    "Kh 9h 7h 4h 2h",
    "9c 9d 9h 2s 2c",
    "9c 9d 9h 9s 2c",
    "5d 4d 3d 2d Ad",
  ].map(ev);
  for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThan(order[i - 1] as number);
});

test("kickers and ties", () => {
  expect(ev("Ac Ad Kh 7s 2c")).toBeGreaterThan(ev("Ac Ad Qh 7s 2c"));
  expect(ev("Ac Ad Kh 7s 2c")).toBe(ev("As Ah Kd 7c 2d"));
  expect(ev("Kc Kd 5h 5s Ac")).toBeGreaterThan(ev("Kc Kd 5h 5s Qc"));
  expect(ev("Kc Kd 5h 5s 2c")).toBeGreaterThan(ev("Qc Qd Jh Js Ac"));
  expect(ev("6c 5d 4h 3s 2c")).toBeGreaterThan(ev("5c 4d 3h 2s Ac"));
  expect(ev("Ah Kh Qh Jh 9h")).toBeGreaterThan(ev("Kd Qd Jd Td 8d"));
  expect(ev("9c 9d 9h 2s 2c")).toBeGreaterThan(ev("8c 8d 8h As Ac"));
  expect(ev("As Ks Qs Js Ts")).toBeGreaterThan(ev("5d 4d 3d 2d Ad"));
});

test("seven cards: picks the best five", () => {
  expect(cat("Ah Kh 7c 8h 9h Th 2d")).toBe("flush");
  expect(cat("Ah Ad 7c 8h 9h Th Jd")).toBe("straight");
  expect(cat("Ah Ad Ac Ks Kh 2c 3d")).toBe("full house");
  expect(ev("Ah Ad 7c 8h 9h Th Jd")).toBe(ev("7c 8h 9h Th Jd"));
  // board plays: both hands tie on the board's straight
  expect(ev("2c 3d Th Jd Qc Kh As")).toBe(ev("7h 7d Th Jd Qc Kh As"));
  // the six-card straight uses the higher end
  expect(ev("4c 5d 6h 7d 8c 9h 2s")).toBe(ev("5d 6h 7d 8c 9h"));
});

test("all 2,598,960 five-card hands fall into exactly 7,462 distinct ranks", () => {
  const seen = new Set<number>();
  const perCategory = new Array<number>(9).fill(0);
  const pick: number[] = [0, 0, 0, 0, 0];
  for (let a = 0; a < 48; a++)
    for (let b = a + 1; b < 49; b++)
      for (let c = b + 1; c < 50; c++)
        for (let d = c + 1; d < 51; d++)
          for (let e = d + 1; e < 52; e++) {
            pick[0] = a; pick[1] = b; pick[2] = c; pick[3] = d; pick[4] = e;
            const r = evaluate5(pick);
            if (!seen.has(r)) {
              seen.add(r);
              perCategory[r >> 20]!++;
            }
          }
  expect(seen.size).toBe(7462);
  // published class counts per category
  expect(perCategory).toEqual([1277, 2860, 858, 858, 10, 1277, 156, 156, 10]);
}, 60_000);
