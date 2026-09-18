import { applyTableMove, claimDailyBonus, createAccount, type Account, giftChips } from "../src/account";
import { ConflictError, type Store } from "../src/store";
import type { SessionHandRecord } from "../src/table";

const DAY = 86_400_000;
const T0 = 1_756_000_000_000;

export function hand(userId: string, sessionId: string, handIndex: number, bots = ["b1", "b2", "b3", "b4", "b5"]): SessionHandRecord {
  return {
    tableId: "kitchen",
    sessionId,
    handIndex,
    seed: handIndex,
    setup: {
      smallBlind: 50,
      bigBlind: 100,
      button: 0,
      handId: `${sessionId}#${handIndex}`,
      seed: handIndex,
      seats: [{ playerId: userId, stack: 10_000 }, ...bots.map((playerId) => ({ playerId, stack: 15_000 }))],
    },
    events: [
      { type: "handStarted", setup: { smallBlind: 50, bigBlind: 100, button: 0, seats: [{ playerId: userId, stack: 10_000 }], handId: `${sessionId}#${handIndex}`, seed: handIndex } },
      { type: "action", seat: 1, action: { type: "raise", to: 300 }, amount: 300, thinkMs: 420 },
      { type: "streetDealt", street: "flop", cards: [1, 2, 3] },
      { type: "handComplete", stacks: [10_000, 15_000, 15_000, 15_000, 15_000, 15_000] },
    ],
  };
}

const conflicts = (p: Promise<unknown>) => p.then(() => false, (e) => (e instanceof ConflictError ? true : Promise.reject(e)));

async function ledgerMatches(store: Store, userId: string) {
  const account = await store.getAccount(userId);
  const sum = (await store.entries(userId)).reduce((t, e) => t + e.amount, 0);
  expect(account?.bankroll).toBe(sum);
}

/** Every Store implementation must pass this suite unchanged. */
export function runStoreContract(name: string, factory: () => Promise<Store> | Store) {
  describe(`${name} store contract`, () => {
    let store: Store;
    beforeEach(async () => {
      store = await factory();
    });

    async function created(userId: string): Promise<Account> {
      await store.postEntry(undefined, createAccount(userId, T0));
      return (await store.getAccount(userId)) as Account;
    }

    test("create, read back, a repeated create is already applied", async () => {
      expect(await store.getAccount("u1")).toBeUndefined();
      const a = await created("u1");
      expect(a).toEqual({ userId: "u1", bankroll: 50_000, version: 0 });
      expect(await store.postEntry(undefined, createAccount("u1", T0 + 1))).toStrictEqual(a);
      expect((await store.entries("u1")).map((e) => e.kind)).toEqual(["welcome"]);
      await ledgerMatches(store, "u1");
    });

    test("a stale expected conflicts and writes nothing; a fresh one advances the version", async () => {
      const a = await created("u1");
      await store.postEntry(a, applyTableMove(a, -6_000, "s1", "k1", T0 + 1));
      const b = (await store.getAccount("u1")) as Account;
      expect(b).toEqual({ userId: "u1", bankroll: 44_000, version: 1 });
      expect(await conflicts(store.postEntry(a, applyTableMove(a, -6_000, "s1", "k2", T0 + 2)))).toBe(true);
      expect(await store.getAccount("u1")).toEqual(b);
      expect((await store.entries("u1")).length).toBe(2);
      await ledgerMatches(store, "u1");
    });

    test("a replayed posting after the balance is restored is a no-op (no ABA)", async () => {
      const a = await created("u1");
      const buyIn = applyTableMove(a, -6_000, "s1", "k3", T0 + 1);
      await store.postEntry(a, buyIn);
      const b = (await store.getAccount("u1")) as Account;
      await store.postEntry(b, applyTableMove(b, 6_000, "s1", "k4", T0 + 2));
      expect((await store.getAccount("u1"))?.bankroll).toBe(50_000);
      expect((await store.postEntry(a, buyIn)).bankroll).toBe(50_000);
      expect((await store.getAccount("u1"))?.bankroll).toBe(50_000);
      expect((await store.entries("u1")).length).toBe(3);
      await ledgerMatches(store, "u1");
    });

    test("concurrent bonus claims from one read: one entry, every caller gets the stored account", async () => {
      const a = await created("u1");
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => store.postEntry(a, claimDailyBonus(a, T0 + i))));
      for (const r of results) expect(r).toStrictEqual(results[0]);
      expect((await store.getAccount("u1"))?.bankroll).toBe(55_000);
      expect((await store.entries("u1")).filter((e) => e.kind === "bonus").length).toBe(1);
      await ledgerMatches(store, "u1");
    });

    test("concurrent overdraft-sized cash-outs from one read: exactly one wins, never negative", async () => {
      const a = await created("u1");
      const results = await Promise.all(Array.from({ length: 5 }, (_, i) => conflicts(store.postEntry(a, applyTableMove(a, -50_000, "s1", `race${i}`, T0)))));
      expect(results.filter((c) => !c).length).toBe(1);
      expect((await store.getAccount("u1"))?.bankroll).toBe(0);
      await ledgerMatches(store, "u1");
    });

    test("a same-day bonus from a fresh read is rejected by the store", async () => {
      const a = await created("u1");
      await store.postEntry(a, claimDailyBonus(a, T0));
      const fresh = (await store.getAccount("u1")) as Account;
      // a client that forgot lastBonusAt (or lies) still cannot mint
      const lying = { ...fresh, lastBonusAt: T0 - DAY };
      expect(await store.postEntry(fresh, claimDailyBonus(lying, T0 + 1))).toStrictEqual(fresh);
      expect((await store.entries("u1")).filter((e) => e.kind === "bonus").length).toBe(1);
      // next day is fine, and lastBonusAt advances so day two is also once only
      const next = (await store.getAccount("u1")) as Account;
      await store.postEntry(next, claimDailyBonus(next, T0 + DAY));
      const day2 = (await store.getAccount("u1")) as Account;
      expect(day2.bankroll).toBe(60_000);
      expect(day2.lastBonusAt).toBe(T0 + DAY);
      expect(await store.postEntry(day2, claimDailyBonus({ ...day2, lastBonusAt: T0 }, T0 + DAY + 1))).toStrictEqual(day2);
      expect((await store.entries("u1")).filter((e) => e.kind === "bonus").length).toBe(2);
    });

    test("the store derives lastBonusAt itself: a client cannot omit, backdate, or erase it", async () => {
      const a = await created("u1");
      // bonus posting whose account omits lastBonusAt: stored value still becomes the entry time
      const bonus = claimDailyBonus(a, T0);
      delete bonus.account.lastBonusAt;
      await store.postEntry(a, bonus);
      expect((await store.getAccount("u1"))?.lastBonusAt).toBe(T0);
      // non-bonus posting from an account with lastBonusAt stripped: stored value survives
      const b = (await store.getAccount("u1")) as Account;
      const move = applyTableMove(b, -1_000, "s1", "k6", T0 + 1);
      delete move.account.lastBonusAt;
      await store.postEntry(b, move);
      expect((await store.getAccount("u1"))?.lastBonusAt).toBe(T0);
      const c = (await store.getAccount("u1")) as Account;
      const forgetful = { userId: c.userId, bankroll: c.bankroll, version: c.version };
      expect(await store.postEntry(c, claimDailyBonus(forgetful, T0 + 2))).toStrictEqual(c);
      expect((await store.entries("u1")).filter((e) => e.kind === "bonus").length).toBe(1);
      // a bonus posting whose account backdates lastBonusAt cannot rewind the stored value
      const d = (await store.getAccount("u1")) as Account;
      const dayTwo = claimDailyBonus(d, T0 + DAY);
      dayTwo.account.lastBonusAt = T0 - DAY;
      await store.postEntry(d, dayTwo);
      expect((await store.getAccount("u1"))?.lastBonusAt).toBe(T0 + DAY);
      // entry.at is validated
      const e = (await store.getAccount("u1")) as Account;
      const bad = applyTableMove(e, -1, "s1", "k7", T0);
      bad.entry.at = NaN;
      await expect(store.postEntry(e, bad)).rejects.toThrow(/epoch milliseconds/);
      await ledgerMatches(store, "u1");
    });

    test("a hand-built bonus cannot backdate entry.at, oversize the amount, or use an unknown kind", async () => {
      const a = await created("u1");
      await store.postEntry(a, claimDailyBonus(a, T0));
      const b = (await store.getAccount("u1")) as Account;
      // entry.at in an earlier UTC day than the stored claim
      const backdated = claimDailyBonus({ ...b, lastBonusAt: T0 - 2 * DAY }, T0 - DAY);
      expect(await conflicts(store.postEntry(b, backdated))).toBe(true);
      // alternating days from a stale clock never advances past the stored day
      expect(await conflicts(store.postEntry(b, claimDailyBonus({ ...b, lastBonusAt: 0 }, 86_400_000)))).toBe(true);
      expect((await store.getAccount("u1"))?.lastBonusAt).toBe(T0);
      // oversized bonus
      const big = claimDailyBonus(b, T0 + DAY);
      big.entry.amount = 9_000_000;
      big.account.bankroll = b.bankroll + 9_000_000;
      await expect(store.postEntry(b, big)).rejects.toThrow(/daily bonus amount/);
      // unknown kind
      const odd = applyTableMove(b, 1_000, "s1", "k8", T0 + 1);
      (odd.entry as { kind: string }).kind = "jackpot";
      await expect(store.postEntry(b, odd)).rejects.toThrow(/unknown entry kind/);
      expect((await store.entries("u1")).length).toBe(2);
      await ledgerMatches(store, "u1");
    });

    test("a gift posts once through the store, and a non-positive or mis-keyed one is refused", async () => {
      const a = await created("u1");
      const g = giftChips(a, 100_000, "gift:restake-1", T0 + 1);
      const after = await store.postEntry(a, g);
      expect(after.bankroll).toBe(a.bankroll + 100_000);
      expect(after.version).toBe(a.version + 1);
      // the same gift again is already applied: nothing written
      expect(await store.postEntry(after, giftChips(a, 100_000, "gift:restake-1", T0 + 1))).toEqual(after);
      expect((await store.entries("u1")).filter((e) => e.kind === "gift").length).toBe(1);
      // a hand-built gift with a bad amount or key is refused by the store, not just the builder
      const bad = giftChips(after, 100, "gift:restake-2", T0 + 2);
      bad.entry.amount = 0;
      bad.account.bankroll = after.bankroll;
      await expect(store.postEntry(after, bad)).rejects.toThrow(/positive/);
      const wrongKey = giftChips(after, 100, "gift:restake-3", T0 + 3);
      wrongKey.entry.key = "bonus:9";
      await expect(store.postEntry(after, wrongKey)).rejects.toThrow(/gift key/);
      await ledgerMatches(store, "u1");
    });

    test("creation stores only derived fields and validates the userId", async () => {
      const w = createAccount("u7", T0);
      w.account.version = 99;
      w.account.lastBonusAt = T0;
      await store.postEntry(undefined, w);
      expect(await store.getAccount("u7")).toEqual({ userId: "u7", bankroll: 50_000, version: 0 });
      const blank = createAccount("u8", T0);
      blank.account.userId = "";
      blank.entry.userId = "";
      await expect(store.postEntry(undefined, blank)).rejects.toThrow(/userId/);
      expect(await store.getAccount("")).toBeUndefined();
    });

    test("postEntry returns the account as stored, and a repeated key is already applied", async () => {
      const created = await store.postEntry(undefined, createAccount("u1", T0));
      expect(created).toStrictEqual(await store.getAccount("u1"));
      const posting = applyTableMove(created, -6_000, "s1", "s1:join", T0 + 1);
      const first = await store.postEntry(created, posting);
      expect(first).toStrictEqual(await store.getAccount("u1"));
      expect(first.version).toBe(1);
      // same key from a stale or a fresh account: nothing written, stored account returned
      expect(await store.postEntry(created, posting)).toStrictEqual(first);
      expect(await store.postEntry(first, applyTableMove(first, -6_000, "s1", "s1:join", T0 + 9))).toStrictEqual(first);
      expect((await store.entries("u1")).length).toBe(2);
      // the same key again after the balance moved on still does nothing
      const second = await store.postEntry(first, applyTableMove(first, 6_000, "s1", "s1:leave", T0 + 2));
      expect(await store.postEntry(second, applyTableMove(second, -6_000, "s1", "s1:join", T0 + 3))).toStrictEqual(second);
      expect((await store.entries("u1")).length).toBe(3);
      // the same key with a different amount or session is never "applied"
      await expect(store.postEntry(second, applyTableMove(second, -7_000, "s1", "s1:join", T0 + 4))).rejects.toThrow(/different posting/);
      await expect(store.postEntry(second, applyTableMove(second, -6_000, "s2", "s1:join", T0 + 4))).rejects.toThrow(/different posting/);
      // a malformed posting is rejected even when its key was already applied
      const bad = applyTableMove(second, -6_000, "s1", "s1:join", T0 + 4);
      bad.entry.at = NaN;
      await expect(store.postEntry(second, bad)).rejects.toThrow(/epoch milliseconds/);
      expect((await store.entries("u1")).length).toBe(3);
      expect(await store.getAccount("u1")).toStrictEqual(second);
      await ledgerMatches(store, "u1");
    });

    test("saveHand: the same record again is a no-op, a different record at the key throws", async () => {
      await store.saveHand("u1", hand("u1", "s1", 0), T0);
      await store.saveHand("u1", hand("u1", "s1", 0), T0);
      await expect(store.saveHand("u1", { ...hand("u1", "s1", 0), seed: 999 }, T0)).rejects.toThrow(/different record/);
      // same deal, different play: still a different record
      const replayed = hand("u1", "s1", 0);
      replayed.events = [{ type: "handComplete", stacks: [1, 2, 3, 4, 5, 6] }];
      await expect(store.saveHand("u1", replayed, T0)).rejects.toThrow(/different record/);
      // same seed and events, different setup: still a different record
      const reseated = hand("u1", "s1", 0);
      reseated.setup.seats[1]!.playerId = "someone-else";
      await expect(store.saveHand("u1", reseated, T0)).rejects.toThrow(/different record/);
      // the same record with object keys in a different order (what jsonb hands back) is still a no-op
      const reordered = hand("u1", "s1", 0);
      reordered.setup = Object.fromEntries(Object.entries(reordered.setup).reverse()) as typeof reordered.setup;
      reordered.events = reordered.events.map((e) => Object.fromEntries(Object.entries(e).reverse()) as typeof e);
      await store.saveHand("u1", reordered, T0);
      // a different table is a different record
      await expect(store.saveHand("u1", { ...hand("u1", "s1", 0), tableId: "vault" }, T0)).rejects.toThrow(/different record/);
      expect((await store.handsBySession("u1", "s1")).length).toBe(1);
    });

    test("saveHand stores the saved time; a repeat with a later now keeps the first time and writes nothing; a bad now is rejected", async () => {
      await store.saveHand("u1", hand("u1", "s1", 0), T0);
      expect((await store.handsBySession("u1", "s1"))[0]?.savedAt).toBe(T0);
      await store.saveHand("u1", hand("u1", "s1", 0), T0 + DAY);
      expect((await store.handsBySession("u1", "s1"))[0]?.savedAt).toBe(T0);
      await expect(store.saveHand("u1", hand("u1", "s2", 0), 1.5)).rejects.toThrow(/epoch milliseconds/);
      await expect(store.saveHand("u1", hand("u1", "s2", 0), -1)).rejects.toThrow(/epoch milliseconds/);
      expect(await store.handsBySession("u1", "s2")).toEqual([]);
    });

    test("posting against an account that does not exist conflicts", async () => {
      const ghost = createAccount("ghost", T0).account;
      expect(await conflicts(store.postEntry(ghost, applyTableMove(ghost, -1, "s1", "k9", T0)))).toBe(true);
      expect(await store.getAccount("ghost")).toBeUndefined();
      expect(await store.entries("ghost")).toEqual([]);
    });

    test("creation is rejected unless it is exactly the welcome posting", async () => {
      const w = createAccount("u9", T0);
      await expect(store.postEntry(undefined, { ...w, entry: { ...w.entry, amount: 50_001 }, account: { ...w.account, bankroll: 50_001 } })).rejects.toThrow(/welcome/);
      await expect(store.postEntry(undefined, { ...w, entry: { ...w.entry, kind: "bonus" } })).rejects.toThrow(/welcome/);
      expect(await store.getAccount("u9")).toBeUndefined();
      const a = await created("u1");
      await expect(store.postEntry(a, { ...w, account: { ...a, bankroll: a.bankroll + 50_000 }, entry: { ...w.entry, userId: "u1", key: "again" } })).rejects.toThrow(/creation/);
    });

    test("entries come back in write order with every field intact", async () => {
      const a = await created("u1");
      await store.postEntry(a, applyTableMove(a, -6_000, "s1", "k10", T0 + 1));
      const b = (await store.getAccount("u1")) as Account;
      await store.postEntry(b, applyTableMove(b, 7_000, "s1", "k11", T0 + 2));
      expect(await store.entries("u1")).toStrictEqual([
        { userId: "u1", kind: "welcome", amount: 50_000, at: T0, key: "welcome" },
        expect.objectContaining({ userId: "u1", kind: "buyIn", amount: -6_000, at: T0 + 1, sessionId: "s1" }),
        expect.objectContaining({ userId: "u1", kind: "cashOut", amount: 7_000, at: T0 + 2, sessionId: "s1" }),
      ]);
      expect(await store.getAccount("u1")).toStrictEqual({ userId: "u1", bankroll: 51_000, version: 2 });
    });

    test("a join entry carries its table id through the store, and a replay naming another table is a reused key", async () => {
      const a = await created("u1");
      await store.postEntry(a, applyTableMove(a, -6_000, "s1", "s1:join", T0 + 1, "backroom"));
      const b = (await store.getAccount("u1")) as Account;
      await store.postEntry(b, applyTableMove(b, -500, "s1", "s1:add:0", T0 + 2));
      expect(await store.entries("u1")).toEqual([
        { userId: "u1", kind: "welcome", amount: 50_000, at: T0, key: "welcome" },
        { userId: "u1", kind: "buyIn", amount: -6_000, at: T0 + 1, key: "s1:join", sessionId: "s1", tableId: "backroom" },
        { userId: "u1", kind: "buyIn", amount: -500, at: T0 + 2, key: "s1:add:0", sessionId: "s1" },
      ]);
      const c = (await store.getAccount("u1")) as Account;
      await expect(store.postEntry(c, applyTableMove(c, -6_000, "s1", "s1:join", T0 + 3, "kitchen"))).rejects.toThrow(/different posting/);
      await expect(store.postEntry(c, applyTableMove(c, -6_000, "s1", "s1:join", T0 + 3))).rejects.toThrow(/different posting/);
      // the same join again, table and all, is the ordinary already-applied replay
      expect(await store.postEntry(c, applyTableMove(c, -6_000, "s1", "s1:join", T0 + 3, "backroom"))).toStrictEqual(c);
      expect((await store.entries("u1")).length).toBe(3);
      await ledgerMatches(store, "u1");
    });

    test("a table id outside the bounded shape is refused before anything is looked up", async () => {
      const a = await created("u1");
      for (const bad of ["", "back room", "x".repeat(65)]) {
        const posting = applyTableMove(a, -6_000, "s1", "s1:join", T0 + 1);
        posting.entry.tableId = bad;
        await expect(store.postEntry(a, posting)).rejects.toThrow(/tableId/);
      }
      expect((await store.entries("u1")).length).toBe(1);
    });

    test("concurrent creation of the same account: one account, one entry", async () => {
      const results = await Promise.all(Array.from({ length: 6 }, (_, i) => store.postEntry(undefined, createAccount("u1", T0 + i))));
      for (const r of results) expect(r).toStrictEqual(results[0]);
      expect(await store.getAccount("u1")).toStrictEqual({ userId: "u1", bankroll: 50_000, version: 0 });
      expect((await store.entries("u1")).length).toBe(1);
    });

    test("wrong arithmetic, cross-user, and malformed creation postings are rejected without writing", async () => {
      const a = await created("u1");
      const good = applyTableMove(a, -1_000, "s1", "k12", T0);
      await expect(store.postEntry(a, { ...good, account: { ...good.account, bankroll: 1 } })).rejects.toThrow(/arithmetic/);
      await expect(store.postEntry(a, { ...good, entry: { ...good.entry, userId: "u2" } })).rejects.toThrow(/userIds/);
      const b = await created("u2");
      await expect(store.postEntry(b, good)).rejects.toThrow(/userIds/);
      const welcome = createAccount("u3", T0);
      await expect(store.postEntry(undefined, { ...welcome, account: { ...welcome.account, bankroll: 1 } })).rejects.toThrow(/arithmetic/);
      expect(await store.getAccount("u3")).toBeUndefined();
      expect((await store.entries("u1")).length).toBe(1);
      expect((await store.getAccount("u1"))?.version).toBe(0);
    });

    test("saveHand is insert-if-absent and scoped to the owner", async () => {
      await store.saveHand("u1", hand("u1", "s1", 0), T0);
      await expect(store.saveHand("u1", { ...hand("u1", "s1", 0), seed: 999 }, T0)).rejects.toThrow(/different record/);
      const [only] = await store.handsBySession("u1", "s1");
      expect(only?.seed).toBe(0);
      expect((await store.handsBySession("u1", "s1")).length).toBe(1);
      await expect(store.saveHand("u2", hand("u1", "s1", 1), T0)).rejects.toThrow(/belong/);
      await store.saveHand("u2", hand("u2", "s1", 0), T0);
      expect((await store.handsBySession("u1", "s1")).map((r) => r.setup.seats[0]!.playerId)).toEqual(["u1"]);
      expect((await store.handsBySession("u2", "s1")).map((r) => r.setup.seats[0]!.playerId)).toEqual(["u2"]);
      expect(await store.handsBySession("u3", "s1")).toEqual([]);
    });

    test("handsBySession is in index order across interleaved sessions", async () => {
      await store.saveHand("u1", hand("u1", "s1", 2), T0);
      await store.saveHand("u1", hand("u1", "s2", 0), T0);
      await store.saveHand("u1", hand("u1", "s1", 0), T0);
      await store.saveHand("u1", hand("u1", "s1", 1), T0);
      expect((await store.handsBySession("u1", "s1")).map((r) => r.handIndex)).toEqual([0, 1, 2]);
      expect((await store.handsBySession("u1", "s2")).map((r) => r.handIndex)).toEqual([0]);
    });

    test("handsByBot returns only hands where that bot sat, only for that user, in save order", async () => {
      // saved out of index order on purpose: save order, not index order, is the contract
      await store.saveHand("u1", hand("u1", "s1", 5, ["wade", "b2", "b3", "b4", "b5"]), T0);
      await store.saveHand("u1", hand("u1", "s2", 0, ["b1", "b2", "b3", "b4", "b5"]), T0);
      await store.saveHand("u1", hand("u1", "s1", 2, ["wade", "b2", "b3", "b4", "b5"]), T0);
      await store.saveHand("u2", hand("u2", "s9", 0, ["wade", "b2", "b3", "b4", "b5"]), T0);
      const mine = await store.handsByBot("u1", "wade");
      expect(mine.map((r) => [r.sessionId, r.handIndex])).toEqual([["s1", 5], ["s1", 2]]);
      expect(await store.handsByBot("u1", "nobody")).toEqual([]);
      expect(await store.handsByBot("u1", "u1")).toEqual([]);
    });

    test("tallies: won, lost, net per session, a zero delta is neither, a session with no hands is absent", async () => {
      // s1: three hands for u1, hero deltas +600 (won), -400 (lost), 0 (neither)
      await store.saveHand("u1", { ...hand("u1", "s1", 0), setup: { ...hand("u1", "s1", 0).setup, seats: [{ playerId: "u1", stack: 10_000 }, { playerId: "b1", stack: 15_000 }, { playerId: "b2", stack: 15_000 }, { playerId: "b3", stack: 15_000 }, { playerId: "b4", stack: 15_000 }, { playerId: "b5", stack: 15_000 }] }, events: [{ type: "handComplete", stacks: [10_600, 14_400, 15_000, 15_000, 15_000, 15_000] }] }, T0);
      await store.saveHand("u1", { ...hand("u1", "s1", 1), events: [{ type: "handComplete", stacks: [9_600, 15_400, 15_000, 15_000, 15_000, 15_000] }] }, T0);
      await store.saveHand("u1", { ...hand("u1", "s1", 2), events: [{ type: "handComplete", stacks: [10_000, 15_000, 15_000, 15_000, 15_000, 15_000] }] }, T0);
      // s2: one hand for u1, hero delta -1_000 (lost)
      await store.saveHand("u1", { ...hand("u1", "s2", 0), events: [{ type: "handComplete", stacks: [9_000, 16_000, 15_000, 15_000, 15_000, 15_000] }] }, T0);
      // a hand for a different user must not show up in u1's tallies
      await store.saveHand("u2", hand("u2", "s3", 0), T0);

      const tallies = await store.tallies("u1");
      expect([...tallies].sort((a, b) => a.sessionId.localeCompare(b.sessionId))).toEqual([
        { sessionId: "s1", hands: 3, won: 1, lost: 1, net: 200 },
        { sessionId: "s2", hands: 1, won: 0, lost: 1, net: -1_000 },
      ]);
      // a user with no saved hands at all gets an empty list, not a zero row
      expect(await store.tallies("u3")).toEqual([]);
    });

    test("stored data is isolated from caller mutation in both directions", async () => {
      const a = await created("u1");
      const posting = applyTableMove(a, -1_000, "s1", "k13", T0);
      await store.postEntry(a, posting);
      posting.entry.amount = -999_999;
      posting.account.bankroll = 0;
      expect((await store.entries("u1"))[1]?.amount).toBe(-1_000);
      const read = (await store.getAccount("u1")) as Account;
      read.bankroll = 0;
      expect((await store.getAccount("u1"))?.bankroll).toBe(49_000);
      const record = hand("u1", "s1", 0);
      await store.saveHand("u1", record, T0);
      record.setup.seats[0]!.stack = 1;
      const [stored] = await store.handsBySession("u1", "s1");
      expect(stored?.setup.seats[0]!.stack).toBe(10_000);
      stored!.setup.seats[0]!.stack = 2;
      expect((await store.handsBySession("u1", "s1"))[0]?.setup.seats[0]!.stack).toBe(10_000);
    });
  });
}
