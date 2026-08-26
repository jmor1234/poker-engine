import { type Account, applyTableMove, claimDailyBonus, createAccount, type Posting } from "./account";
import type { TableConfig } from "./ladder";
import type { Store } from "./store";
import { addChips, finishHand, type HandResult, join, leave, type Session } from "./table";
import type { Cents, HandState } from "./types";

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
  const posted = await postMove(store, account, sessionId, applyTableMove(account, move.bankrollDelta, sessionId, move.key, now), false);
  return { account: posted, session: move.session };
}

export async function topUp(store: Store, account: Account, session: Session, amount: Cents, now: number): Promise<{ account: Account; session: Session }> {
  const move = addChips(session, amount, account.bankroll);
  const posted = await postMove(store, account, session.sessionId, applyTableMove(account, move.bankrollDelta, session.sessionId, move.key, now), true);
  return { account: posted, session: move.session };
}

/**
 * Cash out and end the sitting. A busted hero posts a zero cash-out: the `leave` entry is the sentinel that closes the
 * session, so it must exist even when no chips come back. The caller discards the session.
 */
export async function leaveTable(store: Store, account: Account, session: Session, now: number): Promise<Account> {
  const move = leave(session);
  const ledger = await store.entries(account.userId);
  if (!ledger.some((e) => e.key === `${session.sessionId}:join`)) throw new Error(`session ${session.sessionId} was never joined`);
  return store.postEntry(account, applyTableMove(account, move.bankrollDelta, session.sessionId, move.key, now));
}

/** Finish the hand and save its record under the authenticated user. The client must not deal again until this returns. */
export async function settleHand(store: Store, account: Account, session: Session, state: HandState): Promise<HandResult> {
  const result = finishHand(session, state);
  await store.saveHand(account.userId, result.record);
  return result;
}

/**
 * Post a chips-to-table move. The sitting must be open (joined, not left), and the move must actually land: if the
 * store reports it already applied, no session is returned, because the one the caller holds is stale.
 */
async function postMove(store: Store, account: Account, sessionId: string, posting: Posting, requireJoin: boolean): Promise<Account> {
  const ledger = await store.entries(account.userId);
  if (requireJoin && !ledger.some((e) => e.key === `${sessionId}:join`)) throw new Error(`session ${sessionId} was never joined`);
  if (ledger.some((e) => e.key === `${sessionId}:leave`)) throw new Error(`session ${sessionId} has already ended`);
  const seen = ledger.some((e) => e.key === posting.entry.key);
  // The store judges a key hit (same posting: applied; different posting: error). Then: a write that landed just now
  // is exactly one version ahead of what the client held; anything else was a dedup, and no session may be returned.
  const posted = await store.postEntry(account, posting);
  if (seen || posted.version !== account.version + 1) {
    throw new AlreadyAppliedError(`${posting.entry.key} was already applied; the session value is stale`);
  }
  return posted;
}
