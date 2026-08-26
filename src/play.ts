import { type Account, applyTableMove, claimDailyBonus, createAccount, type Posting } from "./account";
import type { TableConfig } from "./ladder";
import { ConflictError, type Store } from "./store";
import { addChips, finishHand, type HandResult, join, leave, type Session } from "./table";
import type { Cents, HandState } from "./types";

/**
 * The loop a client runs. Each function is one pure step and one store write. Repeating a function with the same
 * inputs cannot move money or write a record twice: postings carry idempotency keys and hand saves are keyed.
 * A ConflictError means the account changed under the client; nothing moved; re-read and ask again.
 */

/** Read the account, or create it with the welcome gift. Two devices creating at once resolve to one account. */
export async function openAccount(store: Store, userId: string, now: number): Promise<Account> {
  const existing = await store.getAccount(userId);
  if (existing) return existing;
  try {
    return await store.postEntry(undefined, createAccount(userId, now));
  } catch (e) {
    if (!(e instanceof ConflictError)) throw e;
    const again = await store.getAccount(userId);
    if (!again) throw e;
    return again;
  }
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
  const posted = await postMove(store, account, applyTableMove(account, move.bankrollDelta, sessionId, move.key, now));
  return { account: posted, session: move.session };
}

export async function topUp(store: Store, account: Account, session: Session, amount: Cents, now: number): Promise<{ account: Account; session: Session }> {
  const move = addChips(session, amount, account.bankroll);
  const posted = await postMove(store, account, applyTableMove(account, move.bankrollDelta, session.sessionId, move.key, now));
  return { account: posted, session: move.session };
}

/** Cash out and end the sitting. A busted hero posts nothing. The caller discards the session. */
export async function leaveTable(store: Store, account: Account, session: Session, now: number): Promise<Account> {
  const move = leave(session);
  if (move.bankrollDelta === 0) return account;
  return postMove(store, account, applyTableMove(account, move.bankrollDelta, session.sessionId, move.key, now));
}

/** Finish the hand and save its record. The client must not deal again until this returns. */
export async function settleHand(store: Store, session: Session, state: HandState): Promise<HandResult> {
  const result = finishHand(session, state);
  await store.saveHand(session.seats[0]?.playerId ?? "", result.record);
  return result;
}

function postMove(store: Store, account: Account, posting: Posting): Promise<Account> {
  return store.postEntry(account, posting);
}
