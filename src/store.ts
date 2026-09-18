import { type Account, assertEpochMs, assertUserId, DAILY_BONUS, ENTRY_KINDS, type LedgerEntry, type Posting, utcDay, WELCOME_GIFT } from "./account.ts";
import type { SessionHandRecord } from "./table.ts";
import type { Cents } from "./types.ts";

/** A write lost a race. Re-read and decide again. */
export class ConflictError extends Error {
  override readonly name = "ConflictError";
}

/** The hero's per-session hand tally: how many hands, how many won or lost by the hero's own stack delta, and the net of those deltas. */
export interface SessionTally {
  sessionId: string;
  hands: number;
  won: number;
  lost: number;
  net: Cents;
}

export interface Store {
  getAccount(userId: string): Promise<Account | undefined>;
  /**
   * Create (expected undefined) or update an account by compare-and-set on `version`, writing the entry with it.
   * Returns the account as stored. A repeated entry key with the same entry is already applied: nothing is written and
   * the stored account is returned. A repeated key with a different entry throws; it is never retried into success.
   */
  postEntry(expected: Account | undefined, posting: Posting): Promise<Account>;
  /** In write order. */
  entries(userId: string): Promise<LedgerEntry[]>;
  /** Insert-if-absent on (userId, sessionId, handIndex). The same record again is a no-op; a different one throws. Stores `savedAt: now`. */
  saveHand(userId: string, record: SessionHandRecord, now: number): Promise<void>;
  /** By hand index. */
  handsBySession(userId: string, sessionId: string): Promise<SessionHandRecord[]>;
  /** In save order. */
  handsByBot(userId: string, botId: string): Promise<SessionHandRecord[]>;
  /**
   * One row per session that has at least one saved hand; a session with none is absent, never a zero row. Each
   * hand's delta is `handComplete.stacks[0]` minus `setup.seats[0].stack`, the hero's own result for that hand: `won`
   * counts a positive delta, `lost` a negative one, and a zero delta counts as neither.
   */
  tallies(userId: string): Promise<SessionTally[]>;
}

/** Cheap checks on the posting's own shape. Run before anything is looked up, so a malformed posting is never "already applied". */
export function assertPostingShape(expected: Account | undefined, posting: Posting): void {
  const { account, entry } = posting;
  if (account.userId !== entry.userId || (expected && expected.userId !== account.userId)) {
    throw new Error("posting userIds disagree");
  }
  assertEpochMs(entry.at, "entry.at");
  if (typeof entry.key !== "string" || entry.key.length === 0 || entry.key.length > 200) throw new Error("entry key required");
  if (!ENTRY_KINDS.includes(entry.kind)) throw new Error(`unknown entry kind ${String(entry.kind)}`);
  if (!Number.isSafeInteger(entry.amount)) throw new Error("entry amount must be a safe integer");
  // Bounded like a session id, and for the same reason: it is an identifier a stored row carries, not free text.
  if (entry.tableId !== undefined && (typeof entry.tableId !== "string" || !/^[\w.-]{1,64}$/.test(entry.tableId))) {
    throw new Error("entry tableId must be 1..64 characters of letters, digits, _ . -");
  }
}

/** A key hit must be the same posting. Anything else is a reused key, which retrying can never make right. */
export function assertSameEntry(stored: LedgerEntry, incoming: LedgerEntry): void {
  if (stored.kind !== incoming.kind || stored.amount !== incoming.amount || stored.sessionId !== incoming.sessionId || stored.tableId !== incoming.tableId) {
    throw new Error(`entry key ${incoming.key} was already used for a different posting`);
  }
}

/**
 * Decide the account to write from what is stored and the entry alone. The client's `posting.account` is only
 * checked for agreement, never copied: nothing a client sends can set a stored field. Pure, so the Postgres
 * store reuses it verbatim. Call `assertPostingShape` first.
 */
export function validatePosting(stored: Account | undefined, expected: Account | undefined, posting: Posting): Account {
  assertPostingShape(expected, posting);
  const { account, entry } = posting;
  let next: Account;
  if (expected === undefined) {
    if (stored) throw new ConflictError(`account ${account.userId} already exists`);
    assertUserId(account.userId);
    if (entry.kind !== "welcome" || entry.amount !== WELCOME_GIFT) throw new Error("account creation must be the welcome posting");
    next = { userId: account.userId, bankroll: WELCOME_GIFT, version: 0 };
  } else {
    if (!stored) throw new ConflictError(`account ${account.userId} does not exist`);
    if (stored.version !== expected.version) throw new ConflictError(`account ${account.userId} changed`);
    if (entry.kind === "welcome") throw new Error("welcome is only posted at creation");
    if (stored.lastBonusAt !== undefined) assertEpochMs(stored.lastBonusAt, "stored.lastBonusAt");
    if (entry.kind === "bonus") {
      if (entry.amount !== DAILY_BONUS) throw new Error("bonus must be the daily bonus amount");
      // Strictly later day than the last claim: same day, an earlier day, and a rewound clock are all rejected.
      if (stored.lastBonusAt !== undefined && utcDay(entry.at) <= utcDay(stored.lastBonusAt)) {
        throw new ConflictError("daily bonus already claimed today");
      }
    }
    if (entry.kind === "gift") {
      if (!Number.isSafeInteger(entry.amount) || entry.amount <= 0) throw new Error("gift must be positive");
      if (!entry.key.startsWith("gift:")) throw new Error("gift key must start with gift:");
    }
    next = { userId: stored.userId, bankroll: stored.bankroll + entry.amount, version: stored.version + 1 };
    const lastBonusAt = entry.kind === "bonus" ? entry.at : stored.lastBonusAt;
    if (lastBonusAt !== undefined) next.lastBonusAt = lastBonusAt;
  }
  if (next.bankroll < 0 || !Number.isSafeInteger(next.bankroll)) throw new Error(`bankroll would be ${next.bankroll}`);
  if (account.bankroll !== next.bankroll) throw new Error("posting arithmetic does not match the stored balance");
  return next;
}

/** The hero sits at seat 0 and the hero id is the user id. Every store checks this before writing a hand. */
export function assertHandOwner(userId: string, record: SessionHandRecord): void {
  if (record.setup.seats[0]?.playerId !== userId) throw new Error("hand does not belong to this user");
}

/**
 * Same key, same hand: nothing to do. Same key, a different deal or a different play: the client re-dealt a settled
 * hand. Compared field by field, never as a whole object, so `savedAt` (the stored record carries it, an incoming
 * one never does) plays no part: a retry still reads as the same hand.
 */
export function assertSameHand(stored: SessionHandRecord, incoming: SessionHandRecord): void {
  if (
    stored.seed !== incoming.seed ||
    stored.tableId !== incoming.tableId ||
    canonical(stored.setup) !== canonical(incoming.setup) ||
    canonical(stored.events) !== canonical(incoming.events)
  ) {
    throw new Error(`hand ${incoming.sessionId}#${incoming.handIndex} already stored with a different record`);
  }
}

/** JSON with object keys sorted, so a value read back from jsonb (which reorders keys) compares equal to the original. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, (v as Record<string, unknown>)[k]]))
      : v,
  );
}

export function copyEntry(entry: LedgerEntry): LedgerEntry {
  const copy: LedgerEntry = { userId: entry.userId, kind: entry.kind, amount: entry.amount, at: entry.at, key: entry.key };
  if (entry.sessionId !== undefined) copy.sessionId = entry.sessionId;
  if (entry.tableId !== undefined) copy.tableId = entry.tableId;
  return copy;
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

  async postEntry(expected: Account | undefined, posting: Posting): Promise<Account> {
    // No await between read and write: this method is atomic in a single-threaded runtime.
    assertPostingShape(expected, posting);
    const userId = posting.account.userId;
    const stored = this.accounts.get(userId);
    const list = this.ledger.get(userId) ?? [];
    const prior = list.find((e) => e.key === posting.entry.key);
    if (stored && prior) {
      assertSameEntry(prior, posting.entry);
      return { ...stored };
    }
    const next = validatePosting(stored, expected, posting);
    this.accounts.set(next.userId, next);
    list.push(copyEntry({ ...posting.entry, userId: next.userId }));
    this.ledger.set(next.userId, list);
    return { ...next };
  }

  async entries(userId: string): Promise<LedgerEntry[]> {
    return (this.ledger.get(userId) ?? []).map(copyEntry);
  }

  async saveHand(userId: string, record: SessionHandRecord, now: number): Promise<void> {
    assertHandOwner(userId, record);
    assertEpochMs(now);
    const user = this.hands.get(userId) ?? new Map<string, Map<number, SessionHandRecord>>();
    const session = user.get(record.sessionId) ?? new Map<number, SessionHandRecord>();
    const existing = session.get(record.handIndex);
    if (existing) {
      assertSameHand(existing, record);
      return;
    }
    const copy = { ...structuredClone(record), savedAt: now };
    session.set(record.handIndex, copy);
    this.saved.set(userId, [...(this.saved.get(userId) ?? []), copy]);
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

  async tallies(userId: string): Promise<SessionTally[]> {
    const sessions = this.hands.get(userId);
    if (!sessions) return [];
    const result: SessionTally[] = [];
    for (const [sessionId, byIndex] of sessions) {
      let won = 0;
      let lost = 0;
      let net = 0;
      for (const record of byIndex.values()) {
        const complete = record.events.find((e) => e.type === "handComplete");
        if (!complete) throw new Error(`hand in session ${sessionId} has no handComplete event`);
        const delta = complete.stacks[0]! - record.setup.seats[0]!.stack;
        net += delta;
        if (delta > 0) won += 1;
        else if (delta < 0) lost += 1;
      }
      result.push({ sessionId, hands: byIndex.size, won, lost, net });
    }
    return result;
  }
}
