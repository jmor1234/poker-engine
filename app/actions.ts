"use server";

import { randomUUID } from "node:crypto";
import { type Account, canClaimDailyBonus } from "../src/account";
import { buyInRange, LADDER, type TableConfig } from "../src/ladder";
import { claimBonus, currentSession, leaveTable, openAccount, settleHand, sitDown, topUp } from "../src/play";
import { ConflictError, type Store } from "../src/store";
import type { HandResult, Session, SessionSummary } from "../src/table";
import type { Cents, HandState } from "../src/types";
import { requireUserId } from "./auth";
import { seatedAt } from "../src/bots/cast";
import { narrate, seatNames } from "../src/history";
import { getStore } from "./store";

/**
 * The whole server surface. Each action authenticates first, re-reads the account, rebuilds the sitting from stored
 * state, and calls one play function with a server clock. Nothing a caller sends names a user, a time, or a stack.
 */

/**
 * A fresh sitting is seated by a draw over the table's cast, keyed to the session id so the same sitting always
 * draws the same five; one that has played a hand is seated by its records instead.
 */
const botsAt = (table: TableConfig, sessionId: string) => seatedAt(table.id, sessionId).map((m) => m.id);

export async function open(): Promise<{ account: Account; session?: Session }> {
  const userId = await requireUserId();
  const store = await getStore();
  const now = Date.now();
  let account = await openAccount(store, userId, now);
  if (canClaimDailyBonus(account, now)) {
    try {
      account = await claimBonus(store, account, now);
    } catch (e) {
      // Two tabs moved the account at once. Re-read; the conflict may have been another write entirely, so if the
      // bonus is still unclaimed, claim it against the fresh account. A second conflict propagates.
      if (!(e instanceof ConflictError)) throw e;
      account = (await store.getAccount(userId)) ?? account;
      if (canClaimDailyBonus(account, now)) account = await claimBonus(store, account, now);
    }
  }
  const session = await currentSession(store, account, botsAt);
  return session ? { account, session } : { account };
}

/** The open sitting if there is one, whatever table it is at; else a new one at the chosen table for the chosen buy-in. */
export async function sit(tableId: string, buyIn: Cents): Promise<{ account: Account; session: Session }> {
  const userId = await requireUserId();
  const store = await getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  const open = await currentSession(store, account, botsAt);
  if (open) return { account, session: open };
  const table = LADDER.find((t) => t.id === tableId);
  if (!table) throw new Error(`no table ${tableId}`);
  // Validated, never clamped: the client chooses inside the range it was shown.
  const { min, max } = buyInRange(table);
  if (!Number.isInteger(buyIn) || buyIn < min || buyIn > max) throw new Error(`a buy-in at ${table.name} is ${min}..${max} cents, not ${buyIn}`);
  const sessionId = randomUUID();
  return sitDown(store, account, table, sessionId, botsAt(table, sessionId), buyIn, now);
}

/**
 * Top up or re-buy on the open sitting. The table layer enforces the maximum and the re-buy minimum. `sessionId` and
 * `move` are the client's view of which sitting it is looking at and which move it is making: both must match the
 * sitting rebuilt here, so a stale tab can neither fund a sitting it is not showing nor top up twice.
 */
export async function addChips(sessionId: string, move: number, amount: Cents): Promise<{ account: Account; session: Session }> {
  const userId = await requireUserId();
  const store = await getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  if (!Number.isInteger(amount) || amount <= 0) throw new Error(`chips to add is a positive whole number of cents, not ${amount}`);
  const session = await sitting(store, account);
  if (sessionId !== session.sessionId) throw new Error(`the open sitting is ${session.sessionId}, not ${sessionId}`);
  return topUp(store, account, session, move, amount, now);
}

export async function leave(): Promise<{ account: Account; summary: SessionSummary }> {
  const userId = await requireUserId();
  const store = await getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  return leaveTable(store, account, await sitting(store, account), now);
}

export async function settle(state: HandState): Promise<HandResult> {
  const userId = await requireUserId();
  const store = await getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  return settleHand(store, account, await sitting(store, account), state, now);
}

/** Every saved hand of the caller's own session, narrated in full and joined by blank lines, oldest first. */
export async function sessionText(sessionId: string): Promise<string> {
  const userId = await requireUserId();
  const store = await getStore();
  const records = await store.handsBySession(userId, sessionId);
  return records.map((record) => narrate(record, seatNames(record)).join("\n")).join("\n\n");
}

async function sitting(store: Store, account: Account): Promise<Session> {
  const session = await currentSession(store, account, botsAt);
  if (!session) throw new Error("no open sitting");
  return session;
}
