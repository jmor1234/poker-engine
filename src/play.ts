import { type Account, applyTableMove, claimDailyBonus, createAccount, type LedgerEntry, type Posting } from "./account.ts";
import type { TableConfig } from "./ladder.ts";
import type { Store } from "./store.ts";
import { addChips, assertSessionId, finishHand, type HandResult, join, leave, resume, type Session } from "./table.ts";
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
      return { account: await store.postEntry(account, applyTableMove(account, move.bankrollDelta, sessionId, move.key, now)), session: move.session };
    }
    throw new AlreadyAppliedError(`${move.key} was already applied and the sitting has moved on`);
  }
  const posted = await postMove(store, account, ledger, sessionId, applyTableMove(account, move.bankrollDelta, sessionId, move.key, now));
  return { account: posted, session: move.session };
}

export async function topUp(store: Store, account: Account, session: Session, amount: Cents, now: number): Promise<{ account: Account; session: Session }> {
  assertSessionId(session.sessionId);
  const move = addChips(session, amount, account.bankroll);
  const ledger = await store.entries(account.userId);
  if (!ledger.some((e) => e.key === `${session.sessionId}:join`)) throw new Error(`session ${session.sessionId} was never joined`);
  const posted = await postMove(store, account, ledger, session.sessionId, applyTableMove(account, move.bankrollDelta, session.sessionId, move.key, now));
  return { account: posted, session: move.session };
}

/**
 * Cash out and end the sitting. A busted hero posts a zero cash-out: the `leave` entry is the sentinel that closes the
 * session, so it must exist even when no chips come back. The caller discards the session.
 */
export async function leaveTable(store: Store, account: Account, session: Session, now: number): Promise<Account> {
  assertSessionId(session.sessionId);
  const move = leave(session);
  const ledger = await store.entries(account.userId);
  if (!ledger.some((e) => e.key === `${session.sessionId}:join`)) throw new Error(`session ${session.sessionId} was never joined`);
  return store.postEntry(account, applyTableMove(account, move.bankrollDelta, session.sessionId, move.key, now));
}

const JOIN_SUFFIX = ":join";

/**
 * The sitting that is open, rebuilt from stored state alone: the ledger names it (a `<sid>:join` with no `<sid>:leave`)
 * and gives its buy-in, and the saved records carry it forward. Undefined when none is open. More than one open sitting
 * cannot happen (`sitDown` refuses to fund a session that has been left, and callers sit only when none is open), but
 * the invariant is checked here because this is where it is relied on.
 */
export async function currentSession(store: Store, account: Account, table: TableConfig, botIds: string[]): Promise<Session | undefined> {
  const ledger = await store.entries(account.userId);
  const open = ledger.filter(
    (e) => e.kind === "buyIn" && e.key.endsWith(JOIN_SUFFIX) && !ledger.some((other) => other.key === `${e.key.slice(0, -JOIN_SUFFIX.length)}:leave`),
  );
  if (open.length === 0) return undefined;
  if (open.length > 1) throw new Error(`${open.length} open sittings for ${account.userId}: ${open.map((e) => e.key).join(", ")}`);
  const entry = open[0] as LedgerEntry;
  const sessionId = entry.key.slice(0, -JOIN_SUFFIX.length);
  // The rebuild folds the join buy-in through the saved hands; a top-up is chips it cannot see.
  if (ledger.some((e) => e.key.startsWith(`${sessionId}:add:`))) throw new Error(`sitting ${sessionId} was topped up; resume does not support top-ups yet`);
  return resume(table, sessionId, account.userId, botIds, -entry.amount, await store.handsBySession(account.userId, sessionId));
}

/** Finish the hand and save its record under the authenticated user. The client must not deal again until this returns. */
export async function settleHand(store: Store, account: Account, session: Session, state: HandState): Promise<HandResult> {
  assertSessionId(session.sessionId);
  const result = finishHand(session, state);
  await store.saveHand(account.userId, result.record);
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
