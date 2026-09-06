import {
  applyTableMove,
  canClaimDailyBonus,
  claimDailyBonus,
  createAccount,
  DAILY_BONUS,
  utcDay,
  WELCOME_GIFT,
  type LedgerEntry,
  giftChips,
} from "../src/account";
import { buyInRange, LADDER } from "../src/ladder";

const DAY = 86_400_000;
const T0 = 1_756_000_000_000; // some Monday in 2025, mid-day UTC

test("constants match the spec: $500 welcome, $50 daily bonus", () => {
  expect(WELCOME_GIFT).toBe(500 * 100);
  expect(DAILY_BONUS).toBe(50 * 100);
  // and the welcome gift comfortably plays the first table, as the spec says
  const { min, max } = buyInRange(LADDER[0]!);
  expect(WELCOME_GIFT).toBeGreaterThanOrEqual(3 * min);
  expect(WELCOME_GIFT).toBeGreaterThanOrEqual(max);
});

test("a new account has the welcome gift and one ledger entry", () => {
  const { account, entry } = createAccount("u1", T0);
  expect(account).toEqual({ userId: "u1", bankroll: 50_000, version: 0 });
  expect(entry).toEqual({ userId: "u1", kind: "welcome", amount: 50_000, at: T0, key: "welcome" });
  expect(() => createAccount("", T0)).toThrow(/userId/);
});

test("daily bonus timeline: once per UTC day, monotonic against a backwards clock", () => {
  const dayStart = utcDay(T0) * DAY;
  let { account } = createAccount("u1", T0);
  expect(canClaimDailyBonus(account, T0)).toBe(true);
  ({ account } = claimDailyBonus(account, T0));
  expect(account.bankroll).toBe(55_000);
  expect(canClaimDailyBonus(account, T0 + 1)).toBe(false);
  expect(() => claimDailyBonus(account, T0 + 1)).toThrow(/already claimed/);
  expect(canClaimDailyBonus(account, dayStart + DAY - 1)).toBe(false);
  expect(canClaimDailyBonus(account, dayStart + DAY)).toBe(true);
  // clock moves backwards to yesterday: still not claimable
  expect(canClaimDailyBonus(account, T0 - DAY)).toBe(false);
  ({ account } = claimDailyBonus(account, dayStart + DAY));
  expect(account.bankroll).toBe(60_000);
  expect(account.lastBonusAt).toBe(dayStart + DAY);
  // and again the day after
  expect(canClaimDailyBonus(account, dayStart + 2 * DAY + 5)).toBe(true);
});

test("table moves: overdraft boundary, zero cash-out, signs and kinds", () => {
  const { account } = createAccount("u1", T0);
  expect(applyTableMove(account, -50_000, "s1", "k14", T0).account.bankroll).toBe(0);
  expect(() => applyTableMove(account, -50_001, "s1", "k15", T0)).toThrow(/exceeds bankroll/);
  expect(() => applyTableMove(account, -0.5, "s1", "k16", T0)).toThrow(/integer/);
  expect(() => applyTableMove(account, NaN, "s1", "k17", T0)).toThrow(/integer/);
  expect(() => applyTableMove(account, -100, "", "k", T0)).toThrow(/sessionId/);
  expect(() => applyTableMove(account, -100, "s1", "", T0)).toThrow(/key/);
  const busted = applyTableMove(account, 0, "s1", "k18", T0);
  expect(busted.entry).toMatchObject({ userId: "u1", kind: "cashOut", amount: 0, at: T0, sessionId: "s1" });
  const buyIn = applyTableMove(account, -6_000, "s1", "k19", T0);
  expect(buyIn.entry).toMatchObject({ kind: "buyIn", amount: -6_000, sessionId: "s1" });
  const cashOut = applyTableMove(account, 12_345, "s1", "k20", T0);
  expect(cashOut.entry).toMatchObject({ kind: "cashOut", amount: 12_345 });
  expect(cashOut.account.bankroll).toBe(62_345);
});

test("now is validated everywhere it is taken, including a unit-mistake upper bound", () => {
  const { account } = createAccount("u1", T0);
  for (const bad of [NaN, -1, 1.5, Infinity, T0 * 1000, 2 ** 53]) {
    expect(() => createAccount("u2", bad)).toThrow(/epoch milliseconds/);
    expect(() => canClaimDailyBonus(account, bad)).toThrow(/epoch milliseconds/);
    expect(() => claimDailyBonus(account, bad)).toThrow(/epoch milliseconds/);
    expect(() => applyTableMove(account, -100, "s1", "k21", bad)).toThrow(/epoch milliseconds/);
  }
});

test("accounts rehydrated from storage: a bad lastBonusAt throws instead of silently locking the bonus", () => {
  for (const bad of [NaN, -1, 1.5, T0 * 1000]) {
    expect(() => canClaimDailyBonus({ userId: "u1", bankroll: 0, version: 0, lastBonusAt: bad }, T0)).toThrow(/lastBonusAt/);
  }
  expect(canClaimDailyBonus({ userId: "u1", bankroll: 0, version: 0, lastBonusAt: T0 - DAY }, T0)).toBe(true);
  expect(canClaimDailyBonus({ userId: "u1", bankroll: 0, version: 0, lastBonusAt: T0 }, T0)).toBe(false);
});

test("magnitudes are safe integers and the applier guards its own result", () => {
  const { account } = createAccount("u1", T0);
  expect(() => applyTableMove(account, 2 ** 53, "s1", "k22", T0)).toThrow(/safe integer/);
  expect(() => applyTableMove({ userId: "u1", bankroll: Number.MAX_SAFE_INTEGER, version: 0 }, 1, "s1", "k", T0)).toThrow(/bankroll would be/);
  expect(() => applyTableMove({ userId: "u1", bankroll: 10.5, version: 0 }, 1, "s1", "k", T0)).toThrow(/bankroll would be/);
  expect(() => createAccount("x".repeat(129), T0)).toThrow(/userId/);
});

test("a hand-computed sequence: bankroll always equals the ledger sum", () => {
  // create $500, bonus $50, buy in $150, cash out $212.50 -> $612.50
  const entries: LedgerEntry[] = [];
  let p = createAccount("u1", T0);
  entries.push(p.entry);
  p = claimDailyBonus(p.account, T0 + 1);
  entries.push(p.entry);
  p = applyTableMove(p.account, -15_000, "s1", "k23", T0 + 2);
  entries.push(p.entry);
  p = applyTableMove(p.account, 21_250, "s1", "k24", T0 + 3);
  entries.push(p.entry);
  expect(p.account.bankroll).toBe(61_250);
  expect(entries.reduce((t, e) => t + e.amount, 0)).toBe(61_250);
  expect(entries.map((e) => e.kind)).toEqual(["welcome", "bonus", "buyIn", "cashOut"]);
});

test("operations do not mutate their input account", () => {
  const { account } = createAccount("u1", T0);
  const before = { ...account };
  claimDailyBonus(account, T0);
  applyTableMove(account, -100, "s1", "k25", T0);
  expect(account).toEqual(before);
});

test("userId accepts the id shapes auth providers issue and rejects everything else", () => {
  for (const ok of ["u1", "a1b2c3d4-e5f6-7890-abcd-ef1234567890", "user@example.com", "first.last_9", "x".repeat(128)]) {
    expect(createAccount(ok, T0).account.userId).toBe(ok);
  }
  for (const bad of ["", " ", "a b", "x".repeat(129), "tab\there", "quote'", "plus+", "ünïcode", "nul\0"]) {
    expect(() => createAccount(bad, T0), JSON.stringify(bad)).toThrow(/userId/);
  }
});

test("version is copied through untouched by the pure layer", () => {
  const account = { userId: "u1", bankroll: 50_000, version: 7 };
  expect(applyTableMove(account, -100, "s1", "k26", T0).account.version).toBe(7);
  expect(claimDailyBonus(account, T0).account.version).toBe(7);
});

test("a gift is positive, keyed gift:, and sums into the bankroll like any entry", () => {
  const a = createAccount("u1", 1_000).account;
  const g = giftChips(a, 100_000, "gift:2026-09-06", 2_000);
  expect(g.entry).toEqual({ userId: "u1", kind: "gift", amount: 100_000, at: 2_000, key: "gift:2026-09-06" });
  expect(g.account.bankroll).toBe(a.bankroll + 100_000);
  expect(() => giftChips(a, 0, "gift:x", 2_000)).toThrow(/positive/);
  expect(() => giftChips(a, -5, "gift:x", 2_000)).toThrow(/positive/);
  expect(() => giftChips(a, 5.5, "gift:x", 2_000)).toThrow(/positive/);
  expect(() => giftChips(a, 100, "bonus:1", 2_000)).toThrow(/gift key/);
  expect(() => giftChips(a, 100, "gift:", 2_000)).toThrow(/gift key/);
});
