import { type Account, assertEpochMs, type LedgerEntry, type Posting, utcDay, WELCOME_GIFT } from "./account";
import type { SessionHandRecord } from "./table";

/** A write lost a race or repeated one that already happened. Re-read and decide again. */
export class ConflictError extends Error {
  override readonly name = "ConflictError";
}

export interface Store {
  getAccount(userId: string): Promise<Account | undefined>;
  /** Create (expected undefined) or update an account by compare-and-set on `version`, writing the entry with it. */
  postEntry(expected: Account | undefined, posting: Posting): Promise<void>;
  /** In write order. */
  entries(userId: string): Promise<LedgerEntry[]>;
  /** Insert-if-absent on (userId, sessionId, handIndex). Resubmission is a no-op. */
  saveHand(userId: string, record: SessionHandRecord): Promise<void>;
  /** By hand index. */
  handsBySession(userId: string, sessionId: string): Promise<SessionHandRecord[]>;
  /** In save order. */
  handsByBot(userId: string, botId: string): Promise<SessionHandRecord[]>;
}

/**
 * Decide the account to write from what is stored and the entry alone. The client's `posting.account` is only
 * checked for agreement, never copied: nothing a client sends can set a stored field. Pure, so the Postgres
 * store reuses it verbatim.
 */
export function validatePosting(stored: Account | undefined, expected: Account | undefined, posting: Posting): Account {
  const { account, entry } = posting;
  if (account.userId !== entry.userId || (expected && expected.userId !== account.userId)) {
    throw new Error("posting userIds disagree");
  }
  assertEpochMs(entry.at, "entry.at");
  if (!Number.isSafeInteger(entry.amount)) throw new Error("entry amount must be a safe integer");

  let next: Account;
  if (expected === undefined) {
    if (stored) throw new ConflictError(`account ${account.userId} already exists`);
    if (entry.kind !== "welcome" || entry.amount !== WELCOME_GIFT) throw new Error("account creation must be the welcome posting");
    next = { userId: account.userId, bankroll: WELCOME_GIFT, version: 0 };
  } else {
    if (!stored) throw new ConflictError(`account ${account.userId} does not exist`);
    if (stored.version !== expected.version) throw new ConflictError(`account ${account.userId} changed`);
    if (entry.kind === "welcome") throw new Error("welcome is only posted at creation");
    if (entry.kind === "bonus" && stored.lastBonusAt !== undefined && utcDay(stored.lastBonusAt) === utcDay(entry.at)) {
      throw new ConflictError("daily bonus already claimed today");
    }
    next = { userId: stored.userId, bankroll: stored.bankroll + entry.amount, version: stored.version + 1 };
    const lastBonusAt = entry.kind === "bonus" ? entry.at : stored.lastBonusAt;
    if (lastBonusAt !== undefined) next.lastBonusAt = lastBonusAt;
  }
  if (next.bankroll < 0 || !Number.isSafeInteger(next.bankroll)) throw new Error(`bankroll would be ${next.bankroll}`);
  if (account.bankroll !== next.bankroll) throw new Error("posting arithmetic does not match the stored balance");
  return next;
}

export class MemoryStore implements Store {
  private accounts = new Map<string, Account>();
  private ledger = new Map<string, LedgerEntry[]>();
  /** userId -> sessionId -> handIndex -> record. Nested maps so ids never need a delimiter. */
  private hands = new Map<string, Map<string, Map<number, SessionHandRecord>>>();
  /** userId -> records in save order, the same objects as in `hands`. */
  private saved = new Map<string, SessionHandRecord[]>();

  async getAccount(userId: string): Promise<Account | undefined> {
    const a = this.accounts.get(userId);
    return a && { ...a };
  }

  async postEntry(expected: Account | undefined, posting: Posting): Promise<void> {
    // No await between read and write: this method is atomic in a single-threaded runtime.
    const next = validatePosting(this.accounts.get(posting.account.userId), expected, posting);
    this.accounts.set(next.userId, next);
    const list = this.ledger.get(next.userId) ?? [];
    list.push({ ...posting.entry });
    this.ledger.set(next.userId, list);
  }

  async entries(userId: string): Promise<LedgerEntry[]> {
    return (this.ledger.get(userId) ?? []).map((e) => ({ ...e }));
  }

  async saveHand(userId: string, record: SessionHandRecord): Promise<void> {
    if (record.setup.seats[0]?.playerId !== userId) throw new Error("hand does not belong to this user");
    const user = this.hands.get(userId) ?? new Map<string, Map<number, SessionHandRecord>>();
    const session = user.get(record.sessionId) ?? new Map<number, SessionHandRecord>();
    if (!session.has(record.handIndex)) {
      const copy = structuredClone(record);
      session.set(record.handIndex, copy);
      this.saved.set(userId, [...(this.saved.get(userId) ?? []), copy]);
    }
    user.set(record.sessionId, session);
    this.hands.set(userId, user);
  }

  async handsBySession(userId: string, sessionId: string): Promise<SessionHandRecord[]> {
    const session = this.hands.get(userId)?.get(sessionId);
    return [...(session?.values() ?? [])].map((r) => structuredClone(r)).sort((a, b) => a.handIndex - b.handIndex);
  }

  async handsByBot(userId: string, botId: string): Promise<SessionHandRecord[]> {
    return (this.saved.get(userId) ?? [])
      .filter((r) => r.setup.seats.slice(1).some((s) => s.playerId === botId))
      .map((r) => structuredClone(r));
  }
}
