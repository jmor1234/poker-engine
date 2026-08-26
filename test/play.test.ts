import { decide, randomAction } from "../src/bots/decide";
import { LADDER } from "../src/ladder";
import { AlreadyAppliedError, claimBonus, currentSession, leaveTable, openAccount, settleHand, sitDown, topUp } from "../src/play";
import { apply } from "../src/reducer";
import { seededRng } from "../src/rng";
import { legalActions } from "../src/rules";
import { ConflictError, MemoryStore } from "../src/store";
import { HERO_SEAT, startNextHand, type Session } from "../src/table";
import type { HandState } from "../src/types";
import { playerView } from "../src/view";

const T0 = 1_756_000_000_000;
const kitchen = LADDER[0]!;
const bots = ["wade", "jenny", "gary", "lou", "mae"];
const profile = { id: "b", looseness: 0.6, aggression: 0.4 };

function playOut(session: Session, seed: number): HandState {
  let s = startNextHand(session, seed);
  const rng = seededRng(seed);
  while (s.street !== "complete") {
    if (s.toAct === HERO_SEAT) s = apply(s, randomAction(legalActions(s), rng));
    else {
      const d = decide(profile, playerView(s, s.toAct), rng);
      s = apply(s, d.action, d.thinkMs);
    }
  }
  return s;
}

test("openAccount creates once and then only reads", async () => {
  const store = new MemoryStore();
  const a = await openAccount(store, "u1", T0);
  expect(a).toStrictEqual({ userId: "u1", bankroll: 50_000, version: 0 });
  const b = await openAccount(store, "u1", T0 + 1);
  expect(b).toStrictEqual(a);
  expect((await store.entries("u1")).map((e) => e.kind)).toEqual(["welcome"]);
  const both = await Promise.all([openAccount(store, "u2", T0), openAccount(store, "u2", T0)]);
  expect(both[0]).toStrictEqual(both[1]);
  expect((await store.entries("u2")).length).toBe(1);
});

test("a scripted sitting: the ledger holds exactly the moves made, hands are saved once, in order", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  account = await claimBonus(store, account, T0 + 1);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 2));
  expect(account.bankroll).toBe(45_000);
  expect(session.seats[0]!.playerId).toBe("u1");

  let topUps = 0;
  let hand = 0;
  for (; hand < 30; hand++) {
    if (session.seats[0]!.stack === 0) {
      if (account.bankroll < 6_000) break;
      ({ account, session } = await topUp(store, account, session, 6_000, T0 + 100 + hand));
      topUps++;
    } else if (hand % 7 === 0 && session.seats[0]!.stack + 500 <= 15_000) {
      ({ account, session } = await topUp(store, account, session, 500, T0 + 100 + hand));
      topUps++;
    }
    const state = playOut(session, 1000 + hand);
    const result = await settleHand(store, account, session, state);
    // saving twice is a no-op: the save-ordered list does not grow on the retry
    const savedBefore = (await store.handsByBot("u1", "wade")).length;
    const again = await settleHand(store, account, session, state);
    expect((await store.handsByBot("u1", "wade")).length).toBe(savedBefore);
    expect(again.session).toStrictEqual(result.session);
    session = result.session;
    expect((await store.handsBySession("u1", "s1")).length).toBe(hand + 1);
  }
  const stack = session.seats[0]!.stack;
  account = await leaveTable(store, account, session, T0 + 500);
  const after = await leaveTable(store, account, session, T0 + 501);
  expect(after).toStrictEqual(account);

  const entries = await store.entries("u1");
  const counts = entries.reduce<Record<string, number>>((c, e) => ({ ...c, [e.kind]: (c[e.kind] ?? 0) + 1 }), {});
  // leaving always posts, even a zero cash-out when busted: the leave entry is what closes the session
  expect(counts).toEqual({ welcome: 1, bonus: 1, buyIn: 1 + topUps, cashOut: 1 });
  expect(entries.at(-1)).toMatchObject({ kind: "cashOut", amount: stack, key: "s1:leave" });
  expect(entries.reduce((t, e) => t + e.amount, 0)).toBe(account.bankroll);
  expect(account).toStrictEqual(await store.getAccount("u1"));
  expect(hand).toBeGreaterThan(5);
  expect((await store.handsBySession("u1", "s1")).map((r) => r.handIndex)).toEqual(Array.from({ length: hand }, (_, i) => i));
});

test("a stale account conflicts and moves nothing; after a re-read the same request succeeds", async () => {
  const store = new MemoryStore();
  const stale = await openAccount(store, "u1", T0);
  const fresh = await claimBonus(store, stale, T0 + 1);
  await expect(sitDown(store, stale, kitchen, "s1", bots, 10_000, T0 + 2)).rejects.toBeInstanceOf(ConflictError);
  expect((await store.entries("u1")).length).toBe(2);
  const { account } = await sitDown(store, fresh, kitchen, "s1", bots, 10_000, T0 + 2);
  expect(account.bankroll).toBe(45_000);
});

test("a replay of a funding move posts nothing; a session is handed back only while the sitting is untouched", async () => {
  const store = new MemoryStore();
  const account = await openAccount(store, "u1", T0);
  const first = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1);
  // the client never saw the answer and asks again: nothing has happened in the sitting, so the deterministic
  // fresh session is still the truth and is returned, with no second posting
  const again = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1);
  expect(again).toStrictEqual(first);
  expect((await store.entries("u1")).filter((e) => e.kind === "buyIn").length).toBe(1);
  // once a hand has been saved, the same replay must not synthesize a fresh stack
  await settleHand(store, first.account, first.session, playOut(first.session, 1));
  await expect(sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1)).rejects.toBeInstanceOf(AlreadyAppliedError);
  await expect(sitDown(store, first.account, kitchen, "s1", bots, 10_000, T0 + 1)).rejects.toBeInstanceOf(AlreadyAppliedError);
  expect((await store.entries("u1")).filter((e) => e.kind === "buyIn").length).toBe(1);
  const t1 = await topUp(store, first.account, first.session, 500, T0 + 2);
  await expect(topUp(store, first.account, first.session, 500, T0 + 2)).rejects.toBeInstanceOf(AlreadyAppliedError);
  await expect(topUp(store, t1.account, first.session, 500, T0 + 2)).rejects.toBeInstanceOf(AlreadyAppliedError);
  expect((await store.entries("u1")).filter((e) => e.kind === "buyIn").length).toBe(2);
  expect(t1.account).toStrictEqual(await store.getAccount("u1"));
  // a top-up for a session that was never joined is refused before any money moves
  await expect(topUp(store, t1.account, { ...t1.session, sessionId: "ghost" }, 500, T0 + 3)).rejects.toThrow(/never joined/);
  // and once a top-up has landed, a join replay is no longer untouched
  await expect(sitDown(store, t1.account, kitchen, "s1", bots, 10_000, T0 + 1)).rejects.toBeInstanceOf(AlreadyAppliedError);
  // ledger keys cannot be forged through the session value: ids and move counters are validated where they are used
  await expect(topUp(store, t1.account, { ...t1.session, moves: "join" as unknown as number }, 500, T0 + 4)).rejects.toThrow(/moves/);
  await expect(topUp(store, t1.account, { ...t1.session, sessionId: "s1:add" }, 500, T0 + 4)).rejects.toThrow(/sessionId/);
  await expect(leaveTable(store, t1.account, { ...t1.session, sessionId: "s1 " }, T0 + 4)).rejects.toThrow(/sessionId/);
  expect((await store.entries("u1")).length).toBe(3);
});

test("a reused key with a different amount, and a session that already ended, are refused", async () => {
  const store = new MemoryStore();
  const account = await openAccount(store, "u1", T0);
  const first = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1);
  // same sessionId, different buy-in: the join key is taken by a different posting
  await expect(sitDown(store, account, kitchen, "s1", bots, 12_000, T0 + 2)).rejects.toThrow(/already used for a different posting/);
  // stale session value with a different top-up under the same add key
  const t1 = await topUp(store, first.account, first.session, 500, T0 + 3);
  await expect(topUp(store, first.account, first.session, 5_000, T0 + 4)).rejects.toThrow(/already used for a different posting/);
  // after leaving, the same sessionId cannot be funded again, even with the identical buy-in
  const left = await leaveTable(store, t1.account, t1.session, T0 + 5);
  await expect(sitDown(store, left, kitchen, "s1", bots, 10_000, T0 + 6)).rejects.toThrow(/already ended/);
  await expect(topUp(store, left, first.session, 500, T0 + 7)).rejects.toThrow(/already ended/);
  // even an exact replay of a move that landed before the session closed is refused: no funding call returns a session for a closed sitting
  await expect(topUp(store, first.account, first.session, 500, T0 + 3)).rejects.toThrow(/already ended/);
  // session id edges: the longest valid id is accepted (and refused only because s1 ended), the empty id is refused outright
  await expect(sitDown(store, left, kitchen, "a".repeat(64), bots, 6_000, T0 + 10)).resolves.toBeDefined();
  await expect(sitDown(store, left, kitchen, "", bots, 6_000, T0 + 10)).rejects.toThrow(/sessionId/);
  // a second leave with a different stack is a reused key, not a no-op
  await expect(leaveTable(store, left, { ...t1.session, seats: t1.session.seats.map((s, i) => (i === 0 ? { ...s, stack: 1 } : s)) }, T0 + 8)).rejects.toThrow(/different posting/);
  // a leave for a session that was never joined is refused
  await expect(leaveTable(store, left, { ...t1.session, sessionId: "ghost" }, T0 + 9)).rejects.toThrow(/never joined/);
  // a sessionId that could overflow a ledger key is refused before any money moves
  await expect(sitDown(store, left, kitchen, "x".repeat(65), bots, 6_000, T0 + 10)).rejects.toThrow(/sessionId/);
  await expect(sitDown(store, left, kitchen, "has space", bots, 6_000, T0 + 10)).rejects.toThrow(/sessionId/);
  expect((await store.entries("u1")).map((e) => e.kind)).toEqual(["welcome", "buyIn", "buyIn", "cashOut", "buyIn"]);
});

test("a busted hero's leave posts a zero cash-out that closes the session; a re-dealt settled hand is refused", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 6_000, T0 + 1));
  const busted: Session = { ...session, seats: session.seats.map((s, i) => (i === 0 ? { ...s, stack: 0 } : s)) };
  const left = await leaveTable(store, account, busted, T0 + 2);
  expect(left.bankroll).toBe(account.bankroll);
  expect((await store.entries("u1")).at(-1)).toMatchObject({ kind: "cashOut", amount: 0, key: "s1:leave" });
  // the busted sitting cannot be resurrected for free under the same sessionId
  await expect(sitDown(store, left, kitchen, "s1", bots, 6_000, T0 + 3)).rejects.toThrow(/already ended/);
  // nor topped up from a stale session value with a never-used move key: this is the case only a pre-check catches
  await expect(topUp(store, left, { ...session, moves: 7 }, 500, T0 + 4)).rejects.toThrow(/already ended/);
  expect((await store.entries("u1")).length).toBe(3);

  const state = playOut(session, 7);
  await settleHand(store, account, session, state);
  const redealt = playOut(session, 8);
  await expect(settleHand(store, account, session, redealt)).rejects.toThrow(/different record/);
  expect((await store.handsBySession("u1", "s1")).length).toBe(1);
});

test("settleHand writes under the authenticated account, not the session's own seat", async () => {
  const store = new MemoryStore();
  const account = await openAccount(store, "u1", T0);
  const other = await openAccount(store, "u2", T0);
  const { session } = await sitDown(store, account, kitchen, "s1", bots, 6_000, T0 + 1);
  const state = playOut(session, 3);
  await expect(settleHand(store, other, session, state)).rejects.toThrow(/belong/);
  expect(await store.handsBySession("u1", "s1")).toEqual([]);
  expect(await store.handsBySession("u2", "s1")).toEqual([]);
});

test("currentSession rebuilds the open sitting from the ledger and the saved hands, and is empty once it is left", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  expect(await currentSession(store, account, kitchen, bots)).toBeUndefined();

  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  expect(await currentSession(store, account, kitchen, bots)).toStrictEqual(session);

  let hands = 0;
  for (let seed = 500; seed < 512 && session.seats[HERO_SEAT]!.stack > 0; seed++, hands++) {
    session = (await settleHand(store, account, session, playOut(session, seed))).session;
    expect(await currentSession(store, account, kitchen, bots)).toStrictEqual(session);
  }
  expect(hands).toBeGreaterThan(2);

  account = await leaveTable(store, account, session, T0 + 100);
  expect(await currentSession(store, account, kitchen, bots)).toBeUndefined();
});

test("currentSession refuses to guess between two open sittings", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  ({ account } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  ({ account } = await sitDown(store, account, kitchen, "s2", bots, 10_000, T0 + 2));
  await expect(currentSession(store, account, kitchen, bots)).rejects.toThrow(/2 open sittings/);
});

test("currentSession refuses a sitting that was topped up: the rebuild cannot see those chips", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  expect(await currentSession(store, account, kitchen, bots)).toStrictEqual(session);
  ({ account, session } = await topUp(store, account, session, 500, T0 + 2));
  await expect(currentSession(store, account, kitchen, bots)).rejects.toThrow(/topped up/);
});

test("currentSession returns the sitting that is open now, not the one that closed", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  account = await leaveTable(store, account, session, T0 + 2);
  ({ account, session } = await sitDown(store, account, kitchen, "s2", bots, 6_000, T0 + 3));
  const open = await currentSession(store, account, kitchen, bots);
  expect(open).toStrictEqual(session);
  expect(open?.sessionId).toBe("s2");
  expect(open?.seats[HERO_SEAT]?.stack).toBe(6_000);
});
