import { type Account, applyTableMove, claimDailyBonus, createAccount, type LedgerEntry, type Posting } from "./account.ts";
import { tableById, type TableConfig } from "./ladder.ts";
import type { Store } from "./store.ts";
import {
  addChips,
  assertSessionId,
  finishHand,
  type HandResult,
  join,
  leave,
  resume,
  type Session,
  type SessionHandRecord,
  type SessionSummary,
} from "./table.ts";
import type { Cents, HandState } from "./types.ts";

/**
 * The loop a client runs. Each function is one pure step and one store write. Repeating a function with the same
 * inputs cannot move money or write a record twice: postings carry idempotency keys and hand saves are keyed.
 * A ConflictError means the account changed under the client; nothing moved; re-read and ask again.
 */

/**
 * The posting had already been applied, so nothing moved and no session can be handed back: the client's session
 * value is the only record of the stack, and a replay must never synthesize a fresh one. The bankroll is correct.
 */
export class AlreadyAppliedError extends Error {
  override readonly name = "AlreadyAppliedError";
}

/** Read the account, or create it with the welcome gift. Creation is idempotent in the store, so two devices resolve to one. */
export async function openAccount(store: Store, userId: string, now: number): Promise<Account> {
  return (await store.getAccount(userId)) ?? store.postEntry(undefined, createAccount(userId, now));
}

export async function claimBonus(store: Store, account: Account, now: number): Promise<Account> {
  return store.postEntry(account, claimDailyBonus(account, now));
}

export async function sitDown(
  store: Store,
  account: Account,
  table: TableConfig,
  sessionId: string,
  botIds: string[],
  buyIn: Cents,
  now: number,
): Promise<{ account: Account; session: Session }> {
  const move = join(table, sessionId, account.userId, botIds, buyIn, account.bankroll);
  const ledger = await store.entries(account.userId);
  if (ledger.some((e) => e.key === `${sessionId}:leave`)) throw new Error(`session ${sessionId} has already ended`);
  if (ledger.some((e) => e.key === move.key)) {
    // The join landed but the answer was lost. The fresh session is deterministic, and it is still the truth as long
    // as nothing has happened in the sitting: no hand saved, no top-up, no leave. Then, and only then, hand it back.
    const untouched = !ledger.some((e) => e.key.startsWith(`${sessionId}:`) && e.key !== move.key);
    if (untouched && (await store.handsBySession(account.userId, sessionId)).length === 0) {
      return {
        account: await store.postEntry(account, applyTableMove(account, move.bankrollDelta, sessionId, move.key, now, table.id)),
        session: move.session,
      };
    }
    throw new AlreadyAppliedError(`${move.key} was already applied and the sitting has moved on`);
  }
  const posted = await postMove(store, account, ledger, sessionId, applyTableMove(account, move.bankrollDelta, sessionId, move.key, now, table.id));
  return { account: posted, session: move.session };
}

/**
 * Add chips to the sitting. `move` is the caller's count of the money moves this sitting has made, and it is what
 * makes a retry safe: it must be the next one, so the same call twice derives the same `<sid>:add:<move>` key. The
 * store then reports the key already applied and `postMove` throws `AlreadyAppliedError` rather than funding a second
 * top-up. A `move` that is not the next one is refused before the ledger is read, so nothing is written.
 */
export async function topUp(
  store: Store,
  account: Account,
  session: Session,
  move: number,
  amount: Cents,
  now: number,
): Promise<{ account: Account; session: Session }> {
  assertSessionId(session.sessionId);
  if (move !== session.moves) throw new Error(`top-up ${move} is not the next move; the sitting has moved on`);
  const chips = addChips(session, amount, account.bankroll);
  const ledger = await store.entries(account.userId);
  if (!ledger.some((e) => e.key === `${session.sessionId}:join`)) throw new Error(`session ${session.sessionId} was never joined`);
  const posted = await postMove(store, account, ledger, session.sessionId, applyTableMove(account, chips.bankrollDelta, session.sessionId, chips.key, now));
  return { account: posted, session: chips.session };
}

/**
 * Cash out and end the sitting. A busted hero posts a zero cash-out: the `leave` entry is the sentinel that closes the
 * session, so it must exist even when no chips come back. The caller discards the session.
 */
export async function leaveTable(
  store: Store,
  account: Account,
  session: Session,
  now: number,
): Promise<{ account: Account; summary: SessionSummary }> {
  assertSessionId(session.sessionId);
  const move = leave(session);
  const ledger = await store.entries(account.userId);
  if (!ledger.some((e) => e.key === `${session.sessionId}:join`)) throw new Error(`session ${session.sessionId} was never joined`);
  const posted = await store.postEntry(account, applyTableMove(account, move.bankrollDelta, session.sessionId, move.key, now));
  return { account: posted, summary: move.summary };
}

const JOIN_SUFFIX = ":join";

/**
 * The sitting that is open, rebuilt from stored state alone: the ledger names it (a `<sid>:join` with no `<sid>:leave`),
 * names its table and gives its buy-in, the `<sid>:add:<n>` entries give the top-ups, and the saved records carry it
 * forward. Undefined when none is open. More than one open sitting cannot happen (`sitDown` refuses to fund a session
 * that has been left, and callers sit only when none is open), but the invariant is checked here because this is where
 * it is relied on.
 */
export async function currentSession(
  store: Store,
  account: Account,
  botsAt: (table: TableConfig, sessionId: string) => string[],
): Promise<Session | undefined> {
  const ledger = await store.entries(account.userId);
  const open = ledger.filter(
    (e) => e.kind === "buyIn" && e.key.endsWith(JOIN_SUFFIX) && !ledger.some((other) => other.key === `${e.key.slice(0, -JOIN_SUFFIX.length)}:leave`),
  );
  if (open.length === 0) return undefined;
  if (open.length > 1) throw new Error(`${open.length} open sittings for ${account.userId}: ${open.map((e) => e.key).join(", ")}`);
  const entry = open[0] as LedgerEntry;
  const sessionId = entry.key.slice(0, -JOIN_SUFFIX.length);
  if (entry.tableId === undefined) throw new Error(`sitting ${sessionId} names no table`);
  let table: TableConfig;
  try {
    table = tableById(entry.tableId);
  } catch {
    throw new Error(`sitting ${sessionId} names unknown table ${entry.tableId}`);
  }
  const records = await store.handsBySession(account.userId, sessionId);
  return resume(table, sessionId, account.userId, botsFor(table, sessionId, records, botsAt), -entry.amount, topUps(ledger, sessionId), records);
}

/**
 * Who sat. A sitting that has played a hand is answered by its own records, so a table whose cast has since changed
 * still resumes with the faces it was dealt; `resume` refuses records that then disagree with each other. Only a
 * sitting with no hand yet asks the caller, which is where a table meets its cast.
 */
function botsFor(
  table: TableConfig,
  sessionId: string,
  records: SessionHandRecord[],
  botsAt: (table: TableConfig, sessionId: string) => string[],
): string[] {
  const first = records[0];
  return first ? first.setup.seats.slice(1).map((s) => s.playerId) : botsAt(table, sessionId);
}

/**
 * The top-ups posted for this sitting, in ledger order, as positive amounts. The keys were derived from a session value
 * the client once held, so every one is checked here: the exact prefix, an index shape that cannot alias, the buy-in
 * kind, a negative amount, and the whole set exactly `0..k-1`. Anything else throws rather than rebuilding a stack.
 * Two entries cannot share an index: the ledger key is unique per user, so a repeat is the same entry.
 */
function topUps(ledger: LedgerEntry[], sessionId: string): Cents[] {
  const prefix = `${sessionId}:add:`;
  const adds = ledger.filter((e) => e.key.startsWith(prefix));
  const indexes = new Set<number>();
  for (const e of adds) {
    const suffix = e.key.slice(prefix.length);
    if (!/^(0|[1-9][0-9]*)$/.test(suffix)) throw new Error(`top-up key ${e.key} has a malformed index`);
    if (e.kind !== "buyIn" || e.amount >= 0) throw new Error(`top-up ${e.key} is not a chips-to-table posting`);
    indexes.add(Number(suffix));
  }
  for (let n = 0; n < adds.length; n++) {
    if (!indexes.has(n)) throw new Error(`sitting ${sessionId} is missing top-up ${n}`);
  }
  return adds.map((e) => -e.amount);
}

/** Finish the hand and save its record under the authenticated user. The client must not deal again until this returns. */
export async function settleHand(store: Store, account: Account, session: Session, state: HandState, now: number): Promise<HandResult> {
  assertSessionId(session.sessionId);
  const result = finishHand(session, state);
  await store.saveHand(account.userId, result.record, now);
  return result;
}

/**
 * Post a chips-to-table move against a ledger already read. The sitting must not have been left, and the move must
 * actually land now: if the store reports it already applied, no session is returned, because the one the caller
 * holds is stale. `seen` catches the ordinary replay; the version check catches the race where the same key lands
 * between the read and the write (the store then dedups and returns a version that is not exactly one ahead).
 */
async function postMove(store: Store, account: Account, ledger: LedgerEntry[], sessionId: string, posting: Posting): Promise<Account> {
  if (ledger.some((e) => e.key === `${sessionId}:leave`)) throw new Error(`session ${sessionId} has already ended`);
  const seen = ledger.some((e) => e.key === posting.entry.key);
  const posted = await store.postEntry(account, posting);
  if (seen || posted.version !== account.version + 1) {
    throw new AlreadyAppliedError(`${posting.entry.key} was already applied; the session value is stale`);
  }
  return posted;
}
