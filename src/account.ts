import type { Cents } from "./types.ts";

export const WELCOME_GIFT: Cents = 50_000;
export const DAILY_BONUS: Cents = 5_000;

/** Epoch milliseconds for the year 3000. Anything past it is a unit mistake (seconds, microseconds), not a date. */
const MAX_TIME = 32_503_680_000_000;

export interface Account {
  userId: string;
  bankroll: Cents;
  /** Epoch milliseconds of the last daily bonus claim. */
  lastBonusAt?: number;
  /** Incremented by the store on every write. This layer copies it through untouched. */
  version: number;
}

export type EntryKind = "welcome" | "bonus" | "buyIn" | "cashOut" | "gift";

export interface LedgerEntry {
  userId: string;
  kind: EntryKind;
  /** Signed cents; the sum of a user's entries is their bankroll. */
  amount: Cents;
  at: number;
  /** Idempotency key, derived from the inputs so a retry regenerates it. Unique per user in the store. */
  key: string;
  sessionId?: string;
  /** The table a buy-in was made at. Set on the join entry, so the sitting can be named from the ledger alone. */
  tableId?: string;
}

export interface Posting {
  account: Account;
  entry: LedgerEntry;
}

export function createAccount(userId: string, now: number): Posting {
  assertEpochMs(now);
  assertUserId(userId);
  return post({ userId, bankroll: 0, version: 0 }, "welcome", WELCOME_GIFT, now, "welcome");
}

export const ENTRY_KINDS: readonly EntryKind[] = ["welcome", "bonus", "buyIn", "cashOut", "gift"];

/**
 * Chips handed to an account outside the game's own rules: a re-stake after a bust, a make-good. Positive only, keyed
 * `gift:<something>` so a gift can never be mistaken for a bonus and the same gift cannot post twice. Play chips; the
 * operator posts it by hand (`scripts/gift.ts`), never a client.
 */
export function giftChips(account: Account, amount: Cents, key: string, now: number): Posting {
  assertEpochMs(now);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`gift must be a positive whole number of cents, got ${amount}`);
  if (!key.startsWith("gift:") || key.length < 6) throw new Error("gift key must start with gift:");
  return post(account, "gift", amount, now, key);
}

export function assertUserId(userId: unknown): asserts userId is string {
  if (typeof userId !== "string" || !/^[\w.@-]{1,128}$/.test(userId)) throw new Error("userId must be 1..128 characters of letters, digits, _ . @ -");
}

/** UTC calendar day as an integer index. The one place the day boundary is defined. */
export function utcDay(ms: number): number {
  return Math.floor(ms / 86_400_000);
}

export function canClaimDailyBonus(account: Account, now: number): boolean {
  assertEpochMs(now);
  if (account.lastBonusAt === undefined) return true;
  assertEpochMs(account.lastBonusAt, "lastBonusAt");
  return utcDay(now) > utcDay(account.lastBonusAt);
}

export function claimDailyBonus(account: Account, now: number): Posting {
  if (!canClaimDailyBonus(account, now)) throw new Error("daily bonus already claimed today");
  const posted = post(account, "bonus", DAILY_BONUS, now, `bonus:${utcDay(now)}`);
  posted.account.lastBonusAt = now;
  return posted;
}

/** Negative delta: chips to the table (buy-in, top-up). Non-negative: chips back (cash-out; zero when busted). */
export function applyTableMove(account: Account, bankrollDelta: Cents, sessionId: string, key: string, now: number, tableId?: string): Posting {
  assertEpochMs(now);
  if (!sessionId) throw new Error("sessionId required");
  if (!key) throw new Error("key required");
  if (!Number.isSafeInteger(bankrollDelta)) throw new Error(`delta must be a safe integer, got ${bankrollDelta}`);
  if (-bankrollDelta > account.bankroll) throw new Error(`delta ${bankrollDelta} exceeds bankroll`);
  const posted = post(account, bankrollDelta < 0 ? "buyIn" : "cashOut", bankrollDelta, now, key);
  posted.entry.sessionId = sessionId;
  if (tableId !== undefined) posted.entry.tableId = tableId;
  return posted;
}

/** The only way the bankroll changes. Entry and new balance come from the same amount. */
function post(account: Account, kind: EntryKind, amount: Cents, at: number, key: string): Posting {
  const bankroll = account.bankroll + amount;
  if (bankroll < 0 || !Number.isSafeInteger(bankroll)) throw new Error(`bankroll would be ${bankroll}`);
  return {
    account: { ...account, bankroll },
    entry: { userId: account.userId, kind, amount, at, key },
  };
}

export function assertEpochMs(ms: number, name = "now") {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_TIME) throw new Error(`${name} must be epoch milliseconds, got ${ms}`);
}
