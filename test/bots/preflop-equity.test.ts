import { card } from "../../src/cards.ts";
import { PREFLOP_EQUITY, preflopEquity } from "../../src/bots/preflop-equity.ts";

// Published numbers for a hand against one random hand, ties counted as half.
const PUBLISHED: Record<string, number> = {
  AA: 0.852,
  KK: 0.824,
  AKs: 0.67,
  AKo: 0.653,
  "72o": 0.346,
  "22": 0.503,
  T9s: 0.545,
};

test("matches commonly published reference values within 0.02", () => {
  for (const [key, published] of Object.entries(PUBLISHED)) {
    const generated = PREFLOP_EQUITY[key] as number;
    console.log(`${key}: generated ${generated.toFixed(4)}, published ${published}`);
    expect(Math.abs(generated - published)).toBeLessThan(0.02);
  }
});

test("has exactly 169 classes", () => {
  expect(Object.keys(PREFLOP_EQUITY).length).toBe(169);
});

test("every value is a plausible equity", () => {
  for (const [key, v] of Object.entries(PREFLOP_EQUITY)) {
    expect(v, key).toBeGreaterThan(0.3);
    expect(v, key).toBeLessThan(0.9);
  }
});

test("pairs are ordered AA highest to 22 lowest", () => {
  const ranks = "23456789TJQKA";
  const pairEquities = [...ranks].map((r) => PREFLOP_EQUITY[`${r}${r}`] as number);
  for (let i = 1; i < pairEquities.length; i++) {
    expect(pairEquities[i]).toBeGreaterThan(pairEquities[i - 1] as number);
  }
});

test("every suited class beats its offsuit twin", () => {
  const ranks = "23456789TJQKA";
  for (let hi = 0; hi < ranks.length; hi++) {
    for (let lo = 0; lo < hi; lo++) {
      const hc = ranks[hi];
      const lc = ranks[lo];
      const suited = PREFLOP_EQUITY[`${hc}${lc}s`] as number;
      const offsuit = PREFLOP_EQUITY[`${hc}${lc}o`] as number;
      expect(suited, `${hc}${lc}`).toBeGreaterThan(offsuit);
    }
  }
});

test("preflopEquity is symmetric in its two cards", () => {
  const a = card(14, 0);
  const b = card(13, 1);
  expect(preflopEquity(a, b)).toBe(preflopEquity(b, a));
});

test("preflopEquity is independent of the suits chosen for a suited class", () => {
  for (let s = 0; s < 4; s++) {
    const a = card(14, s);
    const b = card(13, s);
    expect(preflopEquity(a, b)).toBe(preflopEquity(card(14, 0), card(13, 0)));
  }
});

test("preflopEquity matches PREFLOP_EQUITY for a sample of classes", () => {
  expect(preflopEquity(card(14, 0), card(14, 1))).toBe(PREFLOP_EQUITY.AA);
  expect(preflopEquity(card(7, 0), card(2, 1))).toBe(PREFLOP_EQUITY["72o"]);
  expect(preflopEquity(card(10, 2), card(9, 2))).toBe(PREFLOP_EQUITY.T9s);
});
