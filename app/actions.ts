"use server";

import { randomUUID } from "node:crypto";
import { type Account, canClaimDailyBonus } from "../src/account";
import { buyInRange, LADDER } from "../src/ladder";
import { claimBonus, currentSession, leaveTable, openAccount, settleHand, sitDown } from "../src/play";
import { ConflictError, type Store } from "../src/store";
import type { HandResult, Session } from "../src/table";
import type { HandState } from "../src/types";
import { requireUserId } from "./auth";
import { CAST } from "../src/bots/cast";
import { getStore } from "./store";

/**
 * The whole server surface. Each action authenticates first, re-reads the account, rebuilds the sitting from stored
 * state, and calls one play function with a server clock. Nothing a caller sends names a user, a time, or a stack.
 */

const TABLE = LADDER[0] as (typeof LADDER)[number];
const BOT_IDS = CAST.map((b) => b.id);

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
  const session = await currentSession(store, account, TABLE, BOT_IDS);
  return session ? { account, session } : { account };
}

/** The open sitting if there is one, else a new one at the Kitchen Table for the whole bankroll, capped at the maximum. */
export async function sit(): Promise<{ account: Account; session: Session }> {
  const userId = await requireUserId();
  const store = await getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  const open = await currentSession(store, account, TABLE, BOT_IDS);
  if (open) return { account, session: open };
  const { min, max } = buyInRange(TABLE);
  if (account.bankroll < min) throw new Error(`a buy-in at ${TABLE.name} is at least ${min} cents; the bankroll is ${account.bankroll}`);
  return sitDown(store, account, TABLE, randomUUID(), BOT_IDS, Math.min(account.bankroll, max), now);
}

export async function leave(): Promise<Account> {
  const userId = await requireUserId();
  const store = await getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  return leaveTable(store, account, await sitting(store, account), now);
}

export async function settle(state: HandState): Promise<HandResult> {
  const userId = await requireUserId();
  const store = await getStore();
  const account = await openAccount(store, userId, Date.now());
  return settleHand(store, account, await sitting(store, account), state);
}

async function sitting(store: Store, account: Account): Promise<Session> {
  const session = await currentSession(store, account, TABLE, BOT_IDS);
  if (!session) throw new Error("no open sitting");
  return session;
}
