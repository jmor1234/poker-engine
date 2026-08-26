import type { Cents } from "./types";

export const WELCOME_GIFT: Cents = 50_000;
export const DAILY_BONUS: Cents = 5_000;

export interface Account {
  userId: string;
  bankroll: Cents;
  /** Epoch milliseconds of the last daily bonus claim. */
  lastBonusAt?: number;
}

export type EntryKind = "welcome" | "bonus" | "buyIn" | "cashOut";

export interface LedgerEntry {
  userId: string;
  kind: EntryKind;
  /** Signed cents; the sum of a user's entries is their bankroll. */
  amount: Cents;
  at: number;
  sessionId?: string;
}

export interface Posting {
  account: Account;
  entry: LedgerEntry;
}

export function createAccount(userId: string, now: number): Posting {
  assertTime(now);
  if (!userId) throw new Error("userId required");
  return post({ userId, bankroll: 0 }, "welcome", WELCOME_GIFT, now);
}

/** UTC calendar day as an integer index. The one place the day boundary is defined. */
export function utcDay(ms: number): number {
  return Math.floor(ms / 86_400_000);
}

export function canClaimDailyBonus(account: Account, now: number): boolean {
  assertTime(now);
  return account.lastBonusAt === undefined || utcDay(now) > utcDay(account.lastBonusAt);
}

export function claimDailyBonus(account: Account, now: number): Posting {
  if (!canClaimDailyBonus(account, now)) throw new Error("daily bonus already claimed today");
  const posted = post(account, "bonus", DAILY_BONUS, now);
  posted.account.lastBonusAt = now;
  return posted;
}

/** Negative delta: chips to the table (buy-in, top-up). Non-negative: chips back (cash-out; zero when busted). */
export function applyTableMove(account: Account, bankrollDelta: Cents, sessionId: string, now: number): Posting {
  assertTime(now);
  if (!sessionId) throw new Error("sessionId required");
  if (!Number.isInteger(bankrollDelta)) throw new Error(`delta must be an integer, got ${bankrollDelta}`);
  if (-bankrollDelta > account.bankroll) throw new Error(`delta ${bankrollDelta} exceeds bankroll ${account.bankroll}`);
  const posted = post(account, bankrollDelta < 0 ? "buyIn" : "cashOut", bankrollDelta, now);
  posted.entry.sessionId = sessionId;
  return posted;
}

/** The only way the bankroll changes. Entry and new balance come from the same amount. */
function post(account: Account, kind: EntryKind, amount: Cents, at: number): Posting {
  const bankroll = account.bankroll + amount;
  if (bankroll < 0 || !Number.isInteger(bankroll)) throw new Error(`bankroll would be ${bankroll}`);
  return {
    account: { ...account, bankroll },
    entry: { userId: account.userId, kind, amount, at },
  };
}

function assertTime(now: number) {
  if (!Number.isInteger(now) || now < 0) throw new Error(`now must be a non-negative integer, got ${now}`);
}
