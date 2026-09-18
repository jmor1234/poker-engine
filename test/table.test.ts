import { randomAction } from "../src/bots/decide";
import { LADDER, tableById } from "../src/ladder";
import { apply } from "../src/reducer";
import { freshDeck } from "../src/cards";
import { seededRng, shuffle } from "../src/rng";
import { legalActions } from "../src/rules";
import { addChips, finishHand, HERO_SEAT, join, leave, over, placement, replay, resume, type Session, type SessionHandRecord, startNextHand } from "../src/table";
import type { HandState } from "../src/types";

const kitchen = LADDER[0]!; // $0.50/$1, buy-in $60..$150
const bots = ["wade", "jenny", "gary", "lou", "mae"];
const sit = (buyIn = 10_000, bankroll = 50_000) => join(kitchen, "s1", "hero", bots, buyIn, bankroll);

/**
 * Play one hand to completion: hero plays a scripted policy, bots play randomly with a think time
 * drawn from the same rng, so the `thinkMs` channel is part of what replay has to reproduce. The
 * random driver, not `decide`, is what busts bots often enough to exercise the refill path.
 */
function playHand(session: Session, seed: number, hero: (s: HandState) => ReturnType<typeof randomAction>): HandState {
  let s = startNextHand(session, seed);
  const rng = seededRng(seed + 1);
  while (s.street !== "complete") {
    if (s.toAct === HERO_SEAT) {
      s = apply(s, hero(s));
      continue;
    }
    const action = randomAction(legalActions(s), rng);
    s = apply(s, action, 400 + rng.int(2000));
  }
  return s;
}
const heroRandom = (seed: number) => {
  const rng = seededRng(seed);
  return (s: HandState) => randomAction(legalActions(s), rng);
};

test("join: buy-in bounds are inclusive, bots sit with the maximum, bankroll delta is the buy-in", () => {
  expect(sit(6_000).bankrollDelta).toBe(-6_000);
  expect(sit(15_000).bankrollDelta).toBe(-15_000);
  expect(() => sit(5_999)).toThrow(/outside/);
  expect(() => sit(15_001)).toThrow(/outside/);
  const { session } = sit();
  expect(session.seats.map((s) => s.stack)).toEqual([10_000, 15_000, 15_000, 15_000, 15_000, 15_000]);
  expect(session.button).toBe(0);
});

test("join: affordability, amount validity, seat count, distinct ids", () => {
  expect(() => sit(10_000, 9_999)).toThrow(/exceeds bankroll/);
  expect(() => sit(10_000.5)).toThrow(/positive integer/);
  expect(() => sit(-100)).toThrow(/positive integer/);
  expect(() => sit(NaN)).toThrow(/positive integer/);
  expect(() => join(kitchen, "s1", "hero", bots.slice(1), 10_000, 50_000)).toThrow(/need 5 bots/);
  expect(() => join(kitchen, "s1", "hero", ["a", "a", "b", "c", "d"], 10_000, 50_000)).toThrow(/distinct/);
  expect(() => join(kitchen, "s1", "wade", bots, 10_000, 50_000)).toThrow(/distinct/);
});

test("addChips: up to the maximum exactly, never past it, from zero it must reach the minimum", () => {
  const { session } = sit(10_000);
  expect(addChips(session, 5_000, 50_000).session.seats[0]!.stack).toBe(15_000);
  expect(addChips(session, 5_000, 50_000).bankrollDelta).toBe(-5_000);
  expect(() => addChips(session, 5_001, 50_000)).toThrow(/above the maximum/);
  expect(() => addChips(session, 5_000, 4_999)).toThrow(/exceeds bankroll/);
  const busted: Session = { ...session, seats: session.seats.map((s, i) => (i === 0 ? { ...s, stack: 0 } : s)) };
  expect(() => addChips(busted, 5_999, 50_000)).toThrow(/minimum/);
  expect(addChips(busted, 6_000, 50_000).session.seats[0]!.stack).toBe(6_000);
});

test("leave returns the whole hero stack and the session summary", () => {
  expect(leave(sit(12_345).session)).toEqual({
    bankrollDelta: 12_345,
    key: "s1:leave",
    summary: { tableName: kitchen.name, hands: 0, won: 0, lost: 0, net: 0 },
  });
});

test("operations leave their input session untouched", () => {
  const { session } = sit();
  const before = structuredClone(session);
  addChips(session, 1_000, 50_000);
  leave(session);
  const state = playHand(session, 7, heroRandom(7));
  finishHand(session, state);
  expect(session).toEqual(before);
});

test("startNextHand refuses a busted hero with a message that says what to do", () => {
  const { session } = sit();
  const busted: Session = { ...session, seats: session.seats.map((s, i) => (i === 0 ? { ...s, stack: 0 } : s)) };
  expect(() => startNextHand(busted, 1)).toThrow(/add chips or leave/);
});

test("finishHand rejects an incomplete hand and a hand from another session", () => {
  const { session } = sit();
  expect(() => finishHand(session, startNextHand(session, 1))).toThrow(/not complete/);
  const other = join(kitchen, "s2", "hero", ["a", "b", "c", "d", "e"], 10_000, 50_000).session;
  const state = playHand(other, 3, heroRandom(3));
  expect(() => finishHand(session, state)).toThrow(/does not belong/);
});

test("finishHand rejects a hand from another session with the same table and cast", () => {
  const a = sit(10_000).session;
  const b = join(kitchen, "s2", "hero", bots, 15_000, 50_000).session;
  const state = playHand(a, 5, heroRandom(5));
  expect(() => finishHand(b, state)).toThrow(/does not belong/);
});

test("finishHand rejects a stale hand from the same session, even once the button has cycled back", () => {
  let { session } = sit(10_000, 500_000);
  const stale = playHand(session, 1, heroRandom(1));
  session = finishHand(session, stale).session;
  expect(() => finishHand(session, stale)).toThrow(/does not belong/);
  for (let i = 0; i < 5; i++) {
    if (session.seats[0]!.stack === 0) session = addChips(session, 6_000, 500_000).session;
    session = finishHand(session, playHand(session, 10 + i, heroRandom(10 + i))).session;
  }
  expect(session.button).toBe(stale.button);
  expect(() => finishHand(session, stale)).toThrow(/does not belong/);
});

test("finishHand rejects corrupted states", () => {
  const { session } = sit();
  const state = playHand(session, 9, heroRandom(9));
  const noStart = { ...state, events: state.events.slice(1) };
  expect(() => finishHand(session, noStart)).toThrow(/handStarted/);
  const winner = state.seats.findIndex((s) => s.stack > 0);
  expect(() => finishHand(session, forge(state, (seats) => void (seats[winner]!.stack += 1)))).toThrow(/conserve/);
  const swapped = structuredClone(state);
  const started = swapped.events[0];
  if (started?.type === "handStarted") started.setup.seats[0]!.playerId = "impostor";
  expect(() => finishHand(session, swapped)).toThrow(/identity/);
  const donor = state.seats.findIndex((s, i) => i !== 0 && s.stack > 0);
  const drained = forge(state, (seats) => {
    seats[donor]!.stack += 20_000;
    seats[0]!.stack -= 20_000;
  });
  expect(() => finishHand(session, drained)).toThrow(/went to/);
});

/** Forge a completed state's final stacks: the seats and the handComplete event move together, so the state stays self-consistent and the guard under test is the one that fires. */
function forge(state: HandState, edit: (seats: HandState["seats"]) => void): HandState {
  const copy = structuredClone(state);
  edit(copy.seats);
  return { ...copy, events: copy.events.map((e) => (e.type === "handComplete" ? { ...e, stacks: copy.seats.map((s) => s.stack) } : e)) };
}

test("finishHand applies deltas, so a top-up made against the same session value survives", () => {
  const { session } = sit(10_000);
  const state = playHand(session, 11, heroRandom(11));
  const topped = addChips(session, 2_000, 50_000).session;
  const heroDelta = state.seats[0]!.stack - 10_000;
  expect(finishHand(topped, state).session.seats[0]!.stack).toBe(12_000 + heroDelta);
});

test("a sitting: button rotates, hero money is conserved against the engine's own results, busted bots refill", () => {
  let { session } = sit(10_000, 500_000);
  let bankroll = 500_000 - 10_000;
  let heroNet = 0;
  let refillsSeen = 0;
  let invested = 10_000;
  let won = 0;
  let lost = 0;
  const heroShove = (s: HandState) => {
    const legal = legalActions(s);
    if (legal.raise) return { type: "raise" as const, to: legal.raise.max };
    if (legal.bet) return { type: "bet" as const, to: legal.bet.max };
    return legal.call ? { type: "call" as const } : { type: "check" as const };
  };
  for (let hand = 0; hand < 40; hand++) {
    if (session.seats[0]!.stack === 0) {
      const move = addChips(session, 6_000, bankroll);
      session = move.session;
      bankroll += move.bankrollDelta;
      invested += 6_000;
    }
    const before = structuredClone(session);
    const state = playHand(session, 100 + hand, hand % 2 ? heroShove : heroRandom(hand));
    // every third hand, top up the session value while the hand is "in flight" so the delta path is exercised
    let topUpInFlight = 0;
    if (hand % 3 === 0 && before.seats[0]!.stack > 0 && before.seats[0]!.stack + 500 <= 15_000) {
      const move = addChips(session, 500, bankroll);
      session = move.session;
      bankroll += move.bankrollDelta;
      topUpInFlight = 500;
      invested += 500;
    }
    const result = finishHand(session, state);
    session = result.session;

    // independent oracle: the engine's handComplete event says what the hero ended with
    const complete = state.events.at(-1);
    const heroFinal = complete?.type === "handComplete" ? complete.stacks[0]! : NaN;
    const handDelta = heroFinal - before.seats[0]!.stack;
    heroNet += handDelta;
    if (handDelta > 0) won++;
    else if (handDelta < 0) lost++;
    expect(session.won).toBe(won);
    expect(session.lost).toBe(lost);
    expect(session.invested).toBe(invested);
    expect(session.seats[0]!.stack).toBe(heroFinal + topUpInFlight);
    expect(session.seats.slice(1).map((s) => s.stack)).toEqual(
      complete?.type === "handComplete" ? complete.stacks.slice(1).map((s) => (s === 0 ? 15_000 : s)) : [],
    );

    expect(session.button).toBe((before.button + 1) % 6);
    expect(session.handsPlayed).toBe(hand + 1);
    expect(result.record).toMatchObject({ tableId: "kitchen", sessionId: "s1", handIndex: hand, seed: 100 + hand });
    expect(result.record.setup.button).toBe(before.button);

    const tableBefore = before.seats.reduce((t, s) => t + s.stack, 0);
    const tableAfter = session.seats.reduce((t, s) => t + s.stack, 0);
    const refilled = result.refills.reduce((t, r) => t + r.amount, 0);
    expect(tableAfter).toBe(tableBefore + refilled + topUpInFlight);
    for (const r of result.refills) {
      expect(r.seat).not.toBe(HERO_SEAT);
      expect(state.seats[r.seat]!.stack).toBe(0);
      expect(r.amount).toBe(15_000);
    }
    refillsSeen += result.refills.length;
    expect(session.seats.slice(1).every((s) => s.stack > 0)).toBe(true);
  }
  expect(bankroll + session.seats[0]!.stack).toBe(500_000 + heroNet);
  expect(refillsSeen).toBeGreaterThan(0);
  expect(won).toBeGreaterThan(0);
  expect(lost).toBeGreaterThan(0);
  expect(leave(session).summary).toEqual({
    tableName: kitchen.name,
    hands: session.handsPlayed,
    won,
    lost,
    net: session.seats[0]!.stack - invested,
  });
});

test("join stores the table by value", () => {
  const table = structuredClone(kitchen);
  const { session } = join(table, "s1", "hero", bots, 10_000, 50_000);
  table.bigBlind = 999;
  expect(session.table).not.toBe(table);
  expect(session.table.bigBlind).toBe(100);
});

test("money-shaped values come from the setup that played, not from a drifted session", () => {
  const { session } = sit(10_000, 500_000);
  const state = playHand(session, 21, heroRandom(21));
  const drifted: Session = { ...session, table: LADDER[6]!, button: 3 };
  const result = finishHand(drifted, state);
  expect(result.session.button).toBe(1);
  for (const r of result.refills) expect(r.amount).toBe(15_000);
});

test("the record's seed is the seed that shuffled", () => {
  const { session } = sit();
  const state = playHand(session, 33, heroRandom(33));
  const { record } = finishHand(session, state);
  const dealt = record.events.find((e) => e.type === "holeCardsDealt");
  const expected = shuffle(freshDeck(), seededRng(record.seed)).slice(0, 12);
  expect(dealt?.type === "holeCardsDealt" && dealt.cards.flat()).toEqual(expected);
});

test("finishHand rejects a setup that claims more chips than the session holds, a missing seed, and non-integer stacks", () => {
  const { session } = sit(10_000);
  const state = playHand(session, 9, heroRandom(9));
  const rich = forge(state, (seats) => void (seats[0]!.stack += 1_000));
  const started = rich.events[0];
  if (started?.type === "handStarted") started.setup.seats[0]!.stack += 1_000;
  expect(() => finishHand(session, rich)).toThrow(/more than the session holds/);
  const noSeed = structuredClone(state);
  const s0 = noSeed.events[0];
  if (s0?.type === "handStarted") delete s0.setup.seed;
  expect(() => finishHand(session, noSeed)).toThrow(/no seed/);
  const fractional = forge(state, (seats) => {
    const [a, b] = seats.filter((s) => s.stack > 0);
    a!.stack += 0.5;
    b!.stack -= 0.5;
  });
  expect(() => finishHand(session, fractional)).toThrow(/went to/);
  const short = forge(state, (seats) => void seats.pop());
  expect(() => finishHand(session, short)).toThrow(/seat count/);
});

test("replay rebuilds a hand from its record's events alone", () => {
  const { session } = sit();
  for (let seed = 1; seed <= 25; seed++) {
    const state = playHand(session, seed, heroRandom(seed));
    const { record } = finishHand(session, state);
    const again = replay(record);
    expect(again.events).toEqual(record.events);
    expect(again.seats.map((s) => s.stack)).toEqual(state.seats.map((s) => s.stack));
  }
});

/** Play a sitting for real, keeping every record and every session `finishHand` produced: `resume`'s oracle. */
function playedSitting(base: number, hands: number) {
  let session = sit().session;
  const records: SessionHandRecord[] = [];
  const sessions: Session[] = [session];
  let refills = 0;
  for (let i = 0; i < hands && session.seats[HERO_SEAT]!.stack > 0; i++) {
    const done = finishHand(session, playHand(session, base + i, heroRandom(base * 7 + i)));
    records.push(done.record);
    session = done.session;
    sessions.push(session);
    refills += done.refills.length;
  }
  return { records, sessions, refills };
}

test("resume: folding the saved records over the joined session reproduces every session finishHand produced", () => {
  const { records, sessions, refills } = playedSitting(1_016, 20);
  expect(records.length).toBeGreaterThanOrEqual(8);
  expect(refills).toBeGreaterThan(0);
  expect(sessions[6]!.button).toBe(0);
  for (let n = 0; n <= records.length; n++) {
    expect(resume(kitchen, "s1", "hero", bots, 10_000, [], records.slice(0, n))).toStrictEqual(sessions[n]);
  }
});

test("resume: refuses a foreign record, a gap, a swap, and a mislabelled hand", () => {
  const { records } = playedSitting(1_016, 3);
  const [a, b, c] = records;
  const fold = (list: SessionHandRecord[]) => () => resume(kitchen, "s1", "hero", bots, 10_000, [], list);
  expect(fold([{ ...a!, sessionId: "other" }])).toThrow(/belongs to session/);
  expect(fold([{ ...a!, tableId: "elsewhere" }])).toThrow(/belongs to table/);
  expect(fold([a!, c!])).toThrow(/hand index 2/);
  expect(fold([b!, a!])).toThrow(/hand index 1/);
  expect(fold([{ ...b!, handIndex: 0 }])).toThrow(/handId s1#1/);
  expect(fold([{ ...a!, events: a!.events.filter((e) => e.type !== "handComplete") }])).toThrow(/no handComplete/);
});

/** Hero folds every hand, so the hero stack only drifts down by blinds and a top-up can never breach the maximum. */
const heroFolds = () => ({ type: "fold" }) as const;
/** Hero pushes every hand, so a bust and a re-buy actually happen. */
const heroPushes = (s: HandState) => {
  const legal = legalActions(s);
  if (legal.raise) return { type: "raise", to: legal.raise.max } as const;
  if (legal.bet) return { type: "bet", to: legal.bet.max } as const;
  if (legal.call) return { type: "call" } as const;
  return { type: "check" } as const;
};

/** Play a sitting taking the given top-ups before the named hands, keeping exactly what a store would hold. */
function toppedUpSitting(base: number, hands: number, topUps: [number, number][], hero: (s: HandState) => ReturnType<typeof randomAction>) {
  let session = sit().session;
  const records: SessionHandRecord[] = [];
  const adds: number[] = [];
  for (let i = 0; i <= hands; i++) {
    for (const [before, amount] of topUps.filter(([before]) => before === i)) {
      session = addChips(session, amount, 50_000).session;
      adds.push(amount);
    }
    if (i === hands) break;
    const done = finishHand(session, playHand(session, base + i, hero));
    records.push(done.record);
    session = done.session;
  }
  return { session, records, adds };
}

test("resume: top-ups are seated whatever hand they landed before, and moves counts them", () => {
  // before the first hand, mid-sitting, and after the last: the three placements a top-up can have
  const { session, records, adds } = toppedUpSitting(3_101, 6, [[0, 2_000], [3, 1_000], [6, 500]], heroFolds);
  expect(adds).toEqual([2_000, 1_000, 500]);
  expect(records.length).toBe(6);
  expect(resume(kitchen, "s1", "hero", bots, 10_000, adds, records)).toStrictEqual(session);
  expect(session.moves).toBe(3);
});

test("resume: a bust and a re-buy rebuild to the same session", () => {
  let session = sit().session;
  const records: SessionHandRecord[] = [];
  let i = 0;
  for (; session.seats[HERO_SEAT]!.stack > 0 && i < 40; i++) {
    const done = finishHand(session, playHand(session, 3_201 + i, heroPushes));
    records.push(done.record);
    session = done.session;
  }
  expect(session.seats[HERO_SEAT]!.stack).toBe(0);
  session = addChips(session, 6_000, 50_000).session;
  const after = finishHand(session, playHand(session, 3_300, heroFolds));
  records.push(after.record);
  expect(resume(kitchen, "s1", "hero", bots, 10_000, [6_000], records)).toStrictEqual(after.session);
});

test("resume: a record reflecting more chips than the adds fund is refused by the existing guard", () => {
  const { records, adds } = toppedUpSitting(3_101, 4, [[1, 2_000]], heroFolds);
  expect(() => resume(kitchen, "s1", "hero", bots, 10_000, [], records)).toThrow(/started the hand with more than the session holds/);
  expect(() => resume(kitchen, "s1", "hero", bots, 10_000, adds.map((a) => a - 1), records)).toThrow(/started the hand with more than the session holds/);
});

test("a top-up that lands mid-hand is folded into the result, not lost, and resume rebuilds the same stack", () => {
  const { session } = sit();
  const state = playHand(session, 3_401, heroRandom(3_401));
  const topped = addChips(session, 2_000, 50_000);
  expect(topped.bankrollDelta).toBe(-2_000);
  const done = finishHand(topped.session, state);
  const delta = state.seats[HERO_SEAT]!.stack - 10_000;
  expect(done.session.seats[HERO_SEAT]!.stack).toBe(12_000 + delta);
  // bankroll + stack still moved only by the hand: 50_000 paid 10_000 for the seat and 2_000 for the top-up
  expect(38_000 + done.session.seats[HERO_SEAT]!.stack).toBe(50_000 + delta);
  expect(resume(kitchen, "s1", "hero", bots, 10_000, [2_000], [done.record])).toStrictEqual(done.session);
});

// --- Tournaments -----------------------------------------------------------------------------------------------

const grind = tableById("sng-grind");
const sngBuyIn = grind.sng!.buyIn; // 60_000
const sngBots = ["a", "b", "c", "d", "e"];
const sitSng = (sessionId: string, bankroll = 10_000_000) => join(grind, sessionId, "hero", sngBots, sngBuyIn, bankroll);

/**
 * Force a hand's outcome from the session it was dealt from, ignoring what the random play actually did: every seat
 * ends where it started except the loser, whose whole stack moves to the winner. This is what lets a scripted
 * tournament bust exactly the seats a test names, hand after hand, regardless of how the cards fell.
 */
function bustSeats(session: Session, state: HandState, losers: number[], winner: number): HandState {
  const final = session.seats.map((s) => s.stack);
  for (const loser of losers) {
    final[winner] = (final[winner] as number) + (final[loser] as number);
    final[loser] = 0;
  }
  return forge(state, (seats) => final.forEach((stack, i) => void (seats[i]!.stack = stack)));
}
const bustSeat = (session: Session, state: HandState, loser: number, winner: number) => bustSeats(session, state, [loser], winner);

test("a tournament seats everyone at the buy-in and blinds rise by level as hands are played", () => {
  const { session } = sitSng("sg-blinds");
  expect(session.seats.map((s) => s.stack)).toEqual(Array(6).fill(sngBuyIn));
  expect(startNextHand({ ...session, handsPlayed: 9 }, 1)).toMatchObject({ smallBlind: 300, bigBlind: 600 });
  expect(startNextHand({ ...session, handsPlayed: 10 }, 1)).toMatchObject({ smallBlind: 450, bigBlind: 900 });
});

test("a tournament hand that busts two bots shrinks the seats to four, keeps the hero at 0, and moves the button past the busted seats", () => {
  const { session } = sitSng("sg-bust2");
  const staged: Session = { ...session, button: 1 }; // button on seat 1 (bot "a")
  const state = playHand(staged, 11, heroRandom(11));
  // seats 2 ("b") and 3 ("c") bust into the hero, so stepping from the button must skip both
  const twoBust = bustSeats(staged, state, [2, 3], 0);
  const result = finishHand(staged, twoBust);
  expect(result.session.seats.map((s) => s.playerId)).toEqual(["hero", "a", "d", "e"]);
  expect(result.session.seats[0]!.playerId).toBe("hero");
  expect(result.refills).toEqual([]);
  // survivors, in order, are [hero, a, d, e]; the button was on "a" (index 1) and "d" is the next seat still in
  expect(result.session.button).toBe(2);
});

test("a tournament the hero wins: over is won, placement is 1, leave pays six buy-ins as one move", () => {
  let { session } = sitSng("sg-win");
  let seed = 2_000;
  while (over(session) === undefined) {
    const before = session;
    const target = before.seats.findIndex((s, i) => i !== 0 && s.stack > 0);
    const state = bustSeat(before, playHand(before, seed, heroRandom(seed)), target, 0);
    session = finishHand(before, state).session;
    seed++;
  }
  expect(session.seats.length).toBe(1);
  expect(over(session)).toBe("won");
  expect(placement(session)).toBe(1);
  const move = leave(session);
  expect(move.bankrollDelta).toBe(sngBuyIn * 6);
  expect(move.key).toBe("sg-win:leave");
  expect(move.summary).toMatchObject({ placement: 1, prize: sngBuyIn * 6, net: sngBuyIn * 6 - sngBuyIn });
});

test("a tournament the hero loses with two bots left: over is out, placement is 3, leave pays nothing", () => {
  let { session } = sitSng("sg-lose");
  let seed = 2_100;
  // bust three bots into the hero, leaving two, then bust the hero into one of them
  for (let i = 0; i < 3; i++) {
    const before = session;
    const target = before.seats.findIndex((s, idx) => idx !== 0 && s.stack > 0);
    const state = bustSeat(before, playHand(before, seed, heroRandom(seed)), target, 0);
    session = finishHand(before, state).session;
    seed++;
  }
  expect(session.seats.length).toBe(3);
  const before = session;
  const winner = before.seats.findIndex((s, idx) => idx !== 0 && s.stack > 0);
  const finalState = bustSeat(before, playHand(before, seed, heroRandom(seed)), 0, winner);
  session = finishHand(before, finalState).session;

  expect(over(session)).toBe("out");
  expect(session.seats.length).toBe(3);
  expect(placement(session)).toBe(3);
  const move = leave(session);
  expect(move.bankrollDelta).toBe(0);
  expect(move.summary).toMatchObject({ placement: 3, prize: 0, net: -sngBuyIn });
});

test("a tournament forfeited with chips still in play pays nothing and places as if bust now", () => {
  let { session } = sitSng("sg-forfeit");
  const before = session;
  const target = before.seats.findIndex((s, i) => i !== 0 && s.stack > 0);
  const state = bustSeat(before, playHand(before, 2_200, heroRandom(2_200)), target, 0);
  session = finishHand(before, state).session;

  expect(session.seats.length).toBe(5);
  expect(over(session)).toBeUndefined();
  const move = leave(session);
  expect(move.bankrollDelta).toBe(0);
  expect(move.summary).toMatchObject({ placement: 5, prize: 0 });
});

test("addChips is refused for a tournament", () => {
  const { session } = sitSng("sg-add");
  expect(() => addChips(session, 1_000, 10_000_000)).toThrow(/cannot add chips to a tournament/);
});

test("startNextHand refuses an over tournament sitting", () => {
  let { session } = sitSng("sg-over");
  let seed = 2_300;
  while (over(session) === undefined) {
    const before = session;
    const target = before.seats.findIndex((s, i) => i !== 0 && s.stack > 0);
    const state = bustSeat(before, playHand(before, seed, heroRandom(seed)), target, 0);
    session = finishHand(before, state).session;
    seed++;
  }
  expect(() => startNextHand(session, 1)).toThrow(/tournament is over/);
});

/** Play a tournament sitting for real, forcing the first surviving bot to bust into the hero on every hand until `over`. */
function playedTournament(sessionId: string, base: number) {
  let session = sitSng(sessionId).session;
  const records: SessionHandRecord[] = [];
  const sessions: Session[] = [session];
  let i = 0;
  while (over(session) === undefined) {
    const before = session;
    const target = before.seats.findIndex((s, idx) => idx !== 0 && s.stack > 0);
    const state = bustSeat(before, playHand(before, base + i, heroRandom(base + i)), target, 0);
    const done = finishHand(before, state);
    records.push(done.record);
    session = done.session;
    sessions.push(session);
    i++;
  }
  return { records, sessions };
}

test("resume: a won tournament rebuilds to the same session at every step, seats removed and blinds advanced alike", () => {
  const { records, sessions } = playedTournament("sg-resume-win", 2_400);
  expect(sessions.at(-1)!.seats.length).toBe(1);
  for (let n = 0; n <= records.length; n++) {
    expect(resume(grind, "sg-resume-win", "hero", sngBots, sngBuyIn, [], records.slice(0, n))).toStrictEqual(sessions[n]);
  }
});

test("resume: a lost tournament (hero busts with bots still seated) rebuilds to the same session at every step", () => {
  let session = sitSng("sg-resume-lose").session;
  const records: SessionHandRecord[] = [];
  const sessions: Session[] = [session];
  let seed = 2_500;
  for (let i = 0; i < 3; i++) {
    const before = session;
    const target = before.seats.findIndex((s, idx) => idx !== 0 && s.stack > 0);
    const state = bustSeat(before, playHand(before, seed, heroRandom(seed)), target, 0);
    const done = finishHand(before, state);
    records.push(done.record);
    session = done.session;
    sessions.push(session);
    seed++;
  }
  const before = session;
  const winner = before.seats.findIndex((s, idx) => idx !== 0 && s.stack > 0);
  const finalState = bustSeat(before, playHand(before, seed, heroRandom(seed)), 0, winner);
  const done = finishHand(before, finalState);
  records.push(done.record);
  session = done.session;
  sessions.push(session);

  expect(over(session)).toBe("out");
  for (let n = 0; n <= records.length; n++) {
    expect(resume(grind, "sg-resume-lose", "hero", sngBots, sngBuyIn, [], records.slice(0, n))).toStrictEqual(sessions[n]);
  }
});

test("finishHand refuses a handComplete whose stacks disagree with the seats, even conserving chips", () => {
  const { session } = sit();
  const state = playHand(session, 1_301, heroRandom(1_301));
  const complete = state.events.find((e) => e.type === "handComplete")!;
  const big = complete.stacks.indexOf(Math.max(...complete.stacks));
  const other = (big + 1) % complete.stacks.length;
  const moved = complete.stacks.map((stack, i) => (i === big ? stack - 100 : i === other ? stack + 100 : stack));
  const forged: HandState = { ...state, events: state.events.map((e) => (e.type === "handComplete" ? { ...e, stacks: moved } : e)) };
  expect(moved.reduce((t, s) => t + s, 0)).toBe(complete.stacks.reduce((t, s) => t + s, 0));
  expect(() => finishHand(session, forged)).toThrow(/handComplete stacks/);
  expect(finishHand(session, state).record.handIndex).toBe(0);
});
