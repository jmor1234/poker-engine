import { randomAction } from "../src/bots/decide";
import { applyTableMove, type Account } from "../src/account";
import { buyInRange, LADDER, tableById } from "../src/ladder";
import { AlreadyAppliedError, claimBonus, currentSession, leaveTable, openAccount, settleHand, sitDown, topUp } from "../src/play";
import { apply } from "../src/reducer";
import { seededRng } from "../src/rng";
import { legalActions } from "../src/rules";
import { ConflictError, MemoryStore } from "../src/store";
import { castFor, seatedAt } from "../src/bots/cast";
import { HERO_SEAT, join, over, type Session, startNextHand } from "../src/table";
import type { HandState } from "../src/types";

const T0 = 1_756_000_000_000;
const kitchen = LADDER[0]!;
const backroom = LADDER[1]!;
const bots = ["wade", "jenny", "gary", "lou", "mae"];
function playOut(session: Session, seed: number): HandState {
  let s = startNextHand(session, seed);
  const rng = seededRng(seed);
  // random for every seat: the sitting needs busted stacks, which sane bots do not hand out
  while (s.street !== "complete") s = apply(s, randomAction(legalActions(s), rng));
  return s;
}

/** Force a played hand's outcome from the session it was dealt from: every seat ends where it started except the
 * loser, whose whole stack moves to the winner. Lets a scripted tournament bust exactly the seat a test names. */
function bustSeat(session: Session, state: HandState, loser: number, winner: number): HandState {
  const final = session.seats.map((s) => s.stack);
  final[winner] = (final[winner] as number) + (final[loser] as number);
  final[loser] = 0;
  const copy = structuredClone(state);
  final.forEach((stack, i) => void (copy.seats[i]!.stack = stack));
  return { ...copy, events: copy.events.map((e) => (e.type === "handComplete" ? { ...e, stacks: copy.seats.map((s) => s.stack) } : e)) };
}

/** An account funded well past any tournament buy-in, for tests that only care about the ledger's shape. The grant
 * is posted under its own key, outside the `welcome`/`bonus`/session keys a real sitting produces. */
async function richAccount(store: MemoryStore, userId: string, now: number): Promise<Account> {
  const account = await openAccount(store, userId, now);
  return store.postEntry(account, applyTableMove(account, 10_000_000, "seed", "seed:grant", now));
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
      ({ account, session } = await topUp(store, account, session, session.moves, 6_000, T0 + 100 + hand));
      topUps++;
    } else if (hand % 7 === 0 && session.seats[0]!.stack + 500 <= 15_000) {
      ({ account, session } = await topUp(store, account, session, session.moves, 500, T0 + 100 + hand));
      topUps++;
    }
    const state = playOut(session, 1000 + hand);
    const result = await settleHand(store, account, session, state, T0 + 200 + hand);
    expect((await store.handsBySession("u1", "s1")).at(-1)?.savedAt).toBe(T0 + 200 + hand);
    // saving twice is a no-op: the save-ordered list does not grow on the retry
    const savedBefore = (await store.handsByBot("u1", "wade")).length;
    const again = await settleHand(store, account, session, state, T0 + 201 + hand);
    expect((await store.handsByBot("u1", "wade")).length).toBe(savedBefore);
    expect(again.session).toStrictEqual(result.session);
    session = result.session;
    expect((await store.handsBySession("u1", "s1")).length).toBe(hand + 1);
  }
  const stack = session.seats[0]!.stack;
  const left = await leaveTable(store, account, session, T0 + 500);
  account = left.account;
  expect(left.summary).toEqual({ tableName: kitchen.name, hands: session.handsPlayed, won: session.won, lost: session.lost, net: stack - session.invested });
  const after = await leaveTable(store, account, session, T0 + 501);
  expect(after.account).toStrictEqual(account);
  expect(after.summary).toEqual(left.summary);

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
  await settleHand(store, first.account, first.session, playOut(first.session, 1), T0 + 1);
  await expect(sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1)).rejects.toBeInstanceOf(AlreadyAppliedError);
  await expect(sitDown(store, first.account, kitchen, "s1", bots, 10_000, T0 + 1)).rejects.toBeInstanceOf(AlreadyAppliedError);
  expect((await store.entries("u1")).filter((e) => e.kind === "buyIn").length).toBe(1);
  const t1 = await topUp(store, first.account, first.session, 0, 500, T0 + 2);
  await expect(topUp(store, first.account, first.session, 0, 500, T0 + 2)).rejects.toBeInstanceOf(AlreadyAppliedError);
  await expect(topUp(store, t1.account, first.session, 0, 500, T0 + 2)).rejects.toBeInstanceOf(AlreadyAppliedError);
  expect((await store.entries("u1")).filter((e) => e.kind === "buyIn").length).toBe(2);
  expect(t1.account).toStrictEqual(await store.getAccount("u1"));
  // a top-up for a session that was never joined is refused before any money moves
  await expect(topUp(store, t1.account, { ...t1.session, sessionId: "ghost" }, 1, 500, T0 + 3)).rejects.toThrow(/never joined/);
  // and once a top-up has landed, a join replay is no longer untouched
  await expect(sitDown(store, t1.account, kitchen, "s1", bots, 10_000, T0 + 1)).rejects.toBeInstanceOf(AlreadyAppliedError);
  // ledger keys cannot be forged through the session value: ids and move counters are validated where they are used
  await expect(topUp(store, t1.account, { ...t1.session, moves: "join" as unknown as number }, "join" as unknown as number, 500, T0 + 4)).rejects.toThrow(/moves/);
  await expect(topUp(store, t1.account, { ...t1.session, sessionId: "s1:add" }, 1, 500, T0 + 4)).rejects.toThrow(/sessionId/);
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
  const t1 = await topUp(store, first.account, first.session, 0, 500, T0 + 3);
  await expect(topUp(store, first.account, first.session, 0, 5_000, T0 + 4)).rejects.toThrow(/already used for a different posting/);
  // after leaving, the same sessionId cannot be funded again, even with the identical buy-in
  const { account: left } = await leaveTable(store, t1.account, t1.session, T0 + 5);
  await expect(sitDown(store, left, kitchen, "s1", bots, 10_000, T0 + 6)).rejects.toThrow(/already ended/);
  await expect(topUp(store, left, first.session, 0, 500, T0 + 7)).rejects.toThrow(/already ended/);
  // even an exact replay of a move that landed before the session closed is refused: no funding call returns a session for a closed sitting
  await expect(topUp(store, first.account, first.session, 0, 500, T0 + 3)).rejects.toThrow(/already ended/);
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
  const { account: left, summary } = await leaveTable(store, account, busted, T0 + 2);
  expect(left.bankroll).toBe(account.bankroll);
  expect(summary).toEqual({ tableName: kitchen.name, hands: 0, won: 0, lost: 0, net: -6_000 });
  expect((await store.entries("u1")).at(-1)).toMatchObject({ kind: "cashOut", amount: 0, key: "s1:leave" });
  // the busted sitting cannot be resurrected for free under the same sessionId
  await expect(sitDown(store, left, kitchen, "s1", bots, 6_000, T0 + 3)).rejects.toThrow(/already ended/);
  // nor topped up from a stale session value with a never-used move key: this is the case only a pre-check catches
  await expect(topUp(store, left, { ...session, moves: 7 }, 7, 500, T0 + 4)).rejects.toThrow(/already ended/);
  expect((await store.entries("u1")).length).toBe(3);

  const state = playOut(session, 7);
  await settleHand(store, account, session, state, T0 + 5);
  const redealt = playOut(session, 8);
  await expect(settleHand(store, account, session, redealt, T0 + 6)).rejects.toThrow(/different record/);
  expect((await store.handsBySession("u1", "s1")).length).toBe(1);
});

test("settleHand writes under the authenticated account, not the session's own seat", async () => {
  const store = new MemoryStore();
  const account = await openAccount(store, "u1", T0);
  const other = await openAccount(store, "u2", T0);
  const { session } = await sitDown(store, account, kitchen, "s1", bots, 6_000, T0 + 1);
  const state = playOut(session, 3);
  await expect(settleHand(store, other, session, state, T0 + 2)).rejects.toThrow(/belong/);
  expect(await store.handsBySession("u1", "s1")).toEqual([]);
  expect(await store.handsBySession("u2", "s1")).toEqual([]);
});

test("currentSession rebuilds the open sitting from the ledger and the saved hands, and is empty once it is left", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  expect(await currentSession(store, account, () => bots)).toBeUndefined();

  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  expect(await currentSession(store, account, () => bots)).toStrictEqual(session);

  let hands = 0;
  for (let seed = 500; seed < 512 && session.seats[HERO_SEAT]!.stack > 0; seed++, hands++) {
    session = (await settleHand(store, account, session, playOut(session, seed), T0 + 10 + seed)).session;
    expect(await currentSession(store, account, () => bots)).toStrictEqual(session);
  }
  expect(hands).toBeGreaterThan(2);

  ({ account } = await leaveTable(store, account, session, T0 + 100));
  expect(await currentSession(store, account, () => bots)).toBeUndefined();
});

test("currentSession refuses to guess between two open sittings", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  ({ account } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  ({ account } = await sitDown(store, account, kitchen, "s2", bots, 10_000, T0 + 2));
  await expect(currentSession(store, account, () => bots)).rejects.toThrow(/2 open sittings/);
});

test("a sitting at Back Room: the ledger names the table, holds both top-ups, and rebuilds to the same session", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, backroom, "s1", bots, 12_000, T0 + 1));
  const open = await currentSession(store, account, () => bots);
  expect(open).toStrictEqual(session);
  expect(open?.table).toStrictEqual(backroom);

  ({ account, session } = await topUp(store, account, session, session.moves, 3_000, T0 + 2));
  ({ account, session } = await topUp(store, account, session, session.moves, 5_000, T0 + 3));
  expect(session.seats[HERO_SEAT]!.stack).toBe(20_000);
  expect(session.moves).toBe(2);
  expect(await currentSession(store, account, () => bots)).toStrictEqual(session);

  ({ account } = await leaveTable(store, account, session, T0 + 4));
  expect(await currentSession(store, account, () => bots)).toBeUndefined();
  expect((await store.entries("u1")).map((e) => [e.key, e.tableId])).toEqual([
    ["welcome", undefined],
    ["s1:join", "backroom"],
    ["s1:add:0", undefined],
    ["s1:add:1", undefined],
    ["s1:leave", undefined],
  ]);
  expect(account.bankroll).toBe(50_000);
});

test("currentSession rebuilds a sitting topped up between hands", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  session = (await settleHand(store, account, session, playOut(session, 701), T0 + 2)).session;
  const before = session.seats[HERO_SEAT]!.stack;
  ({ account, session } = await topUp(store, account, session, session.moves, 500, T0 + 3));
  expect(session.seats[HERO_SEAT]!.stack).toBe(before + 500);
  expect(await currentSession(store, account, () => bots)).toStrictEqual(session);
  session = (await settleHand(store, account, session, playOut(session, 702), T0 + 4)).session;
  expect(await currentSession(store, account, () => bots)).toStrictEqual(session);
});

test("currentSession refuses a join that names no table and one that names an unknown table", async () => {
  const store = new MemoryStore();
  const account = await openAccount(store, "u1", T0);
  const nameless = await store.postEntry(account, applyTableMove(account, -10_000, "s1", "s1:join", T0 + 1));
  await expect(currentSession(store, nameless, () => bots)).rejects.toThrow(/names no table/);
  const closed = await store.postEntry(nameless, applyTableMove(nameless, 10_000, "s1", "s1:leave", T0 + 2));
  const unknown = await store.postEntry(closed, applyTableMove(closed, -10_000, "s2", "s2:join", T0 + 3, "penthouse"));
  await expect(currentSession(store, unknown, () => bots)).rejects.toThrow(/unknown table penthouse/);
});

test("currentSession refuses malformed, gapped and wrong-way top-up entries", async () => {
  const seeded = async (key: string, amount: number, kind?: "buyIn" | "cashOut") => {
    const store = new MemoryStore();
    let account = await openAccount(store, "u1", T0);
    ({ account } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
    const posting = applyTableMove(account, amount, "s1", key, T0 + 2);
    if (kind) posting.entry.kind = kind;
    account = await store.postEntry(account, posting);
    return { store, account };
  };
  for (const [key, message] of [
    ["s1:add:01", /malformed index/],
    ["s1:add:x", /malformed index/],
    ["s1:add:1", /missing top-up 0/],
  ] as const) {
    const { store, account } = await seeded(key, -500);
    await expect(currentSession(store, account, () => bots)).rejects.toThrow(message);
  }
  // both clauses of the chips-to-table check, each proven alone: the wrong kind with the right sign, then the reverse
  const wrongKind = await seeded("s1:add:0", -500, "cashOut");
  await expect(currentSession(wrongKind.store, wrongKind.account, () => bots)).rejects.toThrow(/not a chips-to-table posting/);
  const wrongWay = await seeded("s1:add:0", 500, "buyIn");
  await expect(currentSession(wrongWay.store, wrongWay.account, () => bots)).rejects.toThrow(/not a chips-to-table posting/);
});

test("a top-up retried with the same move posts once; a move that is not the next one writes nothing", async () => {
  const store = new MemoryStore();
  const account = await openAccount(store, "u1", T0);
  const first = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1);
  const before = await store.entries("u1");
  for (const move of [1, 2, -1]) {
    await expect(topUp(store, first.account, first.session, move, 500, T0 + 2)).rejects.toThrow(/is not the next move/);
  }
  expect(await store.entries("u1")).toStrictEqual(before);

  const t1 = await topUp(store, first.account, first.session, 0, 500, T0 + 2);
  expect(t1.session.moves).toBe(1);
  // the answer was lost, so the client asks again with the same move and amount: the same key, funded once
  await expect(topUp(store, first.account, first.session, 0, 500, T0 + 2)).rejects.toBeInstanceOf(AlreadyAppliedError);
  await expect(topUp(store, t1.account, first.session, 0, 500, T0 + 2)).rejects.toBeInstanceOf(AlreadyAppliedError);
  expect((await store.entries("u1")).filter((e) => e.key === "s1:add:0").length).toBe(1);
  expect(await store.getAccount("u1")).toStrictEqual(t1.account);
  const open = await currentSession(store, t1.account, () => bots);
  expect(open?.moves).toBe(1);
  expect(open?.seats[HERO_SEAT]?.stack).toBe(10_500);
});

test("two sits at two tables from one read: one is funded, the other conflicts", async () => {
  const store = new MemoryStore();
  const account = await openAccount(store, "u1", T0);
  const results = await Promise.allSettled([
    sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1),
    sitDown(store, account, backroom, "s2", bots, 12_000, T0 + 1),
  ]);
  expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
  expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(ConflictError);
  expect((await store.entries("u1")).filter((e) => e.key.endsWith(":join")).length).toBe(1);
  const fresh = (await store.getAccount("u1")) as Awaited<ReturnType<typeof openAccount>>;
  expect(await currentSession(store, fresh, () => bots)).toBeDefined();
});

test("currentSession returns the sitting that is open now, not the one that closed", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  ({ account } = await leaveTable(store, account, session, T0 + 2));
  ({ account, session } = await sitDown(store, account, kitchen, "s2", bots, 6_000, T0 + 3));
  const open = await currentSession(store, account, () => bots);
  expect(open).toStrictEqual(session);
  expect(open?.sessionId).toBe("s2");
  expect(open?.seats[HERO_SEAT]?.stack).toBe(6_000);
});

test("every table seats a draw of five from its cast, in draw order", () => {
  for (const table of LADDER) {
    const ids = seatedAt(table.id, "s1").map((m) => m.id);
    const { session } = join(table, "s1", "hero", ids, buyInRange(table).min, 100_000_000_000);
    expect(session.seats.map((s) => s.playerId)).toEqual(["hero", ...ids]);
  }
});

test("a sitting with a hand behind it seats the ids its records name, not the table's cast", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  const cast = () => castFor(kitchen.id).map((m) => m.id);
  expect(cast()).not.toEqual(bots);

  // Nothing played yet, so the cast is the only source there is.
  expect((await currentSession(store, account, cast))?.seats.map((s) => s.playerId)).toEqual(["u1", ...cast()]);

  session = (await settleHand(store, account, session, playOut(session, 900), T0 + 2)).session;
  const open = await currentSession(store, account, cast);
  expect(open?.seats.map((s) => s.playerId)).toEqual(["u1", ...bots]);
  expect(open).toStrictEqual(session);
});

test("a tournament sitting: the ledger holds the buy-in and, on a win, the pool as one cash-out", async () => {
  const store = new MemoryStore();
  let account = await richAccount(store, "u1", T0);
  const table = tableById("sng-grind");
  const sngBots = seatedAt(table.sng!.castOf, "sg1").map((m) => m.id);
  let session: Session;
  ({ account, session } = await sitDown(store, account, table, "sg1", sngBots, table.sng!.buyIn, T0 + 1));
  expect(session.seats.map((s) => s.stack)).toEqual(Array(6).fill(table.sng!.buyIn));

  let seed = 4_000;
  while (over(session) === undefined) {
    const before = session;
    const target = before.seats.findIndex((s, i) => i !== 0 && s.stack > 0);
    const state = bustSeat(before, playOut(before, seed), target, 0);
    ({ session } = await settleHand(store, account, before, state, T0 + 10 + seed));
    seed++;
  }
  expect(over(session)).toBe("won");

  const { account: after, summary } = await leaveTable(store, account, session, T0 + 999);
  expect(summary).toMatchObject({ placement: 1, prize: table.sng!.buyIn * 6 });
  expect(after.bankroll).toBe(account.bankroll + table.sng!.buyIn * 6);

  // money is at most two ledger entries for the tournament itself: the buy-in and the leave
  const entries = (await store.entries("u1")).filter((e) => e.key !== "seed:grant");
  expect(entries.map((e) => e.kind)).toEqual(["welcome", "buyIn", "cashOut"]);
  expect(entries.at(-1)).toMatchObject({ kind: "cashOut", amount: table.sng!.buyIn * 6, key: "sg1:leave" });
  const all = await store.entries("u1");
  expect(all.reduce((t, e) => t + e.amount, 0)).toBe(after.bankroll);
});

test("a tournament the hero loses: leaveTable posts a zero cash-out that still closes the sitting", async () => {
  const store = new MemoryStore();
  let account = await richAccount(store, "u1", T0);
  const table = tableById("sng-vault");
  const sngBots = seatedAt(table.sng!.castOf, "sg2").map((m) => m.id);
  let session: Session;
  ({ account, session } = await sitDown(store, account, table, "sg2", sngBots, table.sng!.buyIn, T0 + 1));

  let seed = 4_500;
  // bust three bots into the hero, leaving two, then bust the hero into one of them
  for (let i = 0; i < 3; i++) {
    const before = session;
    const target = before.seats.findIndex((s, idx) => idx !== 0 && s.stack > 0);
    const state = bustSeat(before, playOut(before, seed), target, 0);
    ({ session } = await settleHand(store, account, before, state, T0 + 10 + seed));
    seed++;
  }
  const before = session;
  const winner = before.seats.findIndex((s, idx) => idx !== 0 && s.stack > 0);
  const finalState = bustSeat(before, playOut(before, seed), 0, winner);
  ({ session } = await settleHand(store, account, before, finalState, T0 + 10 + seed));
  expect(over(session)).toBe("out");

  const { account: after, summary } = await leaveTable(store, account, session, T0 + 999);
  expect(summary).toMatchObject({ placement: 3, prize: 0 });
  expect(after.bankroll).toBe(account.bankroll);
  const entries = (await store.entries("u1")).filter((e) => e.key !== "seed:grant");
  expect(entries.at(-1)).toMatchObject({ kind: "cashOut", amount: 0, key: "sg2:leave" });
});

test("topUp refuses a tournament sitting; the table layer's own refusal is what stops it", async () => {
  const store = new MemoryStore();
  let account = await richAccount(store, "u1", T0);
  const table = tableById("sng-nosebleeds");
  const sngBots = seatedAt(table.sng!.castOf, "sg3").map((m) => m.id);
  let session: Session;
  ({ account, session } = await sitDown(store, account, table, "sg3", sngBots, table.sng!.buyIn, T0 + 1));
  await expect(topUp(store, account, session, session.moves, 1_000, T0 + 2)).rejects.toThrow(/cannot add chips to a tournament/);
  expect((await store.entries("u1")).filter((e) => e.key !== "seed:grant" && e.key.startsWith("sg3:add"))).toEqual([]);
});

test("currentSession resolves a tournament table by id", async () => {
  const store = new MemoryStore();
  let account = await richAccount(store, "u1", T0);
  const table = tableById("sng-nosebleeds");
  const sngBots = seatedAt(table.sng!.castOf, "sg4").map((m) => m.id);
  let session: Session;
  ({ account, session } = await sitDown(store, account, table, "sg4", sngBots, table.sng!.buyIn, T0 + 1));
  const open = await currentSession(store, account, () => sngBots);
  expect(open).toStrictEqual(session);
  expect(open?.table).toStrictEqual(table);
});

test("a sitting whose records disagree about who sat is refused, not rebuilt", async () => {
  const store = new MemoryStore();
  let account = await openAccount(store, "u1", T0);
  let session: Session;
  ({ account, session } = await sitDown(store, account, kitchen, "s1", bots, 10_000, T0 + 1));
  session = (await settleHand(store, account, session, playOut(session, 910), T0 + 2)).session;

  // The second hand is dealt to a different five. The rebuild seats the first record's ids, so this one cannot fold in.
  const swapped: Session = { ...session, seats: session.seats.map((s, i) => (i === 0 ? s : { ...s, playerId: `other-${i}` })) };
  await settleHand(store, account, swapped, playOut(swapped, 911), T0 + 3);
  expect((await store.handsBySession("u1", "s1")).length).toBe(2);
  await expect(currentSession(store, account, () => bots)).rejects.toThrow(/seat identity changed/);
});
