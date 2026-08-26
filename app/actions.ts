"use server";

import { type Account, canClaimDailyBonus } from "../src/account";
import { buyInRange, LADDER } from "../src/ladder";
import { claimBonus, leaveTable, openAccount, settleHand, sitDown } from "../src/play";
import type { HandResult, Session } from "../src/table";
import type { HandState } from "../src/types";
import { requireUserId } from "./auth";
import { getStore } from "./store";

/**
 * The whole server surface. Each action authenticates first, re-reads the account, and calls one play function with a
 * server clock. Nothing a caller sends names a user or a time.
 */

const BOT_IDS = ["bot-mel", "bot-doyle", "bot-rita", "bot-sam", "bot-yuki"];

const TABLE = LADDER[0] as (typeof LADDER)[number];

export async function open(): Promise<Account> {
  const userId = await requireUserId();
  const store = getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  return canClaimDailyBonus(account, now) ? claimBonus(store, account, now) : account;
}

/** Sit at the Kitchen Table with the whole bankroll, capped at the table maximum. */
export async function sit(sessionId: string): Promise<{ account: Account; session: Session }> {
  const userId = await requireUserId();
  const store = getStore();
  const now = Date.now();
  const account = await openAccount(store, userId, now);
  const { min, max } = buyInRange(TABLE);
  if (account.bankroll < min) throw new Error(`a buy-in at ${TABLE.name} is at least ${min} cents; the bankroll is ${account.bankroll}`);
  return sitDown(store, account, TABLE, sessionId, BOT_IDS, Math.min(account.bankroll, max), now);
}

export async function leave(session: Session): Promise<Account> {
  const userId = await requireUserId();
  const store = getStore();
  const now = Date.now();
  return leaveTable(store, await openAccount(store, userId, now), session, now);
}

export async function settle(session: Session, state: HandState): Promise<HandResult> {
  const userId = await requireUserId();
  const store = getStore();
  return settleHand(store, await openAccount(store, userId, Date.now()), session, state);
}
