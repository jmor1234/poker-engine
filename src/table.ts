import { freshDeck } from "./cards.ts";
import { blindsAt, buyInRange, MAX_BUY_IN_BB, type TableConfig } from "./ladder.ts";
import { apply, dealHand, startHand } from "./reducer.ts";
import { seededRng } from "./rng.ts";
import type { Cents, HandRecord, HandState, SeatSetup, Setup } from "./types.ts";

export const HERO_SEAT = 0;
export const SEATS = 6;

/** A sitting at one table. Immutable: every operation returns a new value. No hand state lives here. */
export interface Session {
  sessionId: string;
  table: TableConfig;
  /** Seat 0 is the hero. */
  seats: SeatSetup[];
  button: number;
  handsPlayed: number;
  /** Count of chip additions so far; part of each top-up's ledger key. */
  moves: number;
  /** Buy-in plus every top-up. */
  invested: Cents;
  /** Hands where the hero's stack delta for the hand was positive. */
  won: number;
  /** Hands where the hero's stack delta for the hand was negative. */
  lost: number;
}

/** What the player sees on leaving: how the sitting went. `placement` and `prize` are set only for a tournament. */
export interface SessionSummary {
  tableName: string;
  hands: number;
  won: number;
  lost: number;
  net: Cents;
  placement?: number;
  prize?: Cents;
}

export interface SessionHandRecord extends HandRecord {
  tableId: string;
  sessionId: string;
  handIndex: number;
  /** Epoch ms the store saved this record at. Set by the store on save; absent on a record saved before the field existed and on a record a client builds. */
  savedAt?: number;
}

export interface MoneyMove {
  session: Session;
  /** Change to the bankroll in cents; negative when chips move to the table. */
  bankrollDelta: Cents;
  /** Ledger idempotency key for this move. */
  key: string;
}

export function join(
  table: TableConfig,
  sessionId: string,
  heroId: string,
  botIds: string[],
  buyIn: Cents,
  bankroll: Cents,
): MoneyMove {
  const { min, max } = buyInRange(table);
  assertAmount(buyIn, bankroll);
  if (buyIn < min || buyIn > max) throw new Error(`buy-in ${buyIn} outside ${min}..${max}`);
  const session = seatSession(table, sessionId, heroId, botIds, buyIn);
  return { session, bankrollDelta: -buyIn, key: `${sessionId}:join` };
}

/**
 * The session a sitting starts from: hero at the buy-in, bots at the table maximum, button 0, nothing played. Shared
 * by `join` and `resume` so a stored buy-in rebuilds to exactly what the join produced without re-running the buy-in
 * range check, which the ladder may have moved since.
 */
function seatSession(table: TableConfig, sessionId: string, heroId: string, botIds: string[], buyIn: Cents): Session {
  assertSessionId(sessionId);
  if (botIds.length !== SEATS - 1) throw new Error(`need ${SEATS - 1} bots, got ${botIds.length}`);
  if (new Set([heroId, ...botIds]).size !== SEATS) throw new Error("player ids must be distinct");
  return {
    sessionId,
    table: structuredClone(table),
    seats: [{ playerId: heroId, stack: buyIn }, ...botIds.map((playerId) => ({ playerId, stack: buyInRange(table).max }))],
    button: 0,
    handsPlayed: 0,
    moves: 0,
    invested: buyIn,
    won: 0,
    lost: 0,
  };
}

/** Top-up or re-buy between hands. Must not exceed the table maximum; from zero it must reach the minimum. Refused
 * for a tournament: no top-up, no re-buy. */
export function addChips(session: Session, amount: Cents, bankroll: Cents): MoneyMove {
  if (session.table.sng) throw new Error("cannot add chips to a tournament");
  assertSessionId(session.sessionId);
  if (!Number.isInteger(session.moves) || session.moves < 0) throw new Error("session moves must be a non-negative integer");
  assertAmount(amount, bankroll);
  const { min, max } = buyInRange(session.table);
  const hero = heroSeat(session);
  const next = hero.stack + amount;
  if (next > max) throw new Error(`stack would be ${next}, above the maximum ${max}`);
  if (hero.stack === 0 && next < min) throw new Error(`re-buy must reach the minimum ${min}`);
  const copy = structuredClone(session);
  heroSeat(copy).stack = next;
  copy.moves = session.moves + 1;
  copy.invested = session.invested + amount;
  return { session: copy, bankrollDelta: -amount, key: `${session.sessionId}:add:${session.moves}` };
}

/**
 * Cash out. For a cash sitting, the whole hero stack. For a tournament, chips at the table never touch the bankroll:
 * leaving pays the pool (six buy-ins) when the hero is the last one standing, else nothing. Leaving before the end is
 * a forfeit, paid and placed exactly as a bust would be. The caller discards the session.
 */
export function leave(session: Session): { bankrollDelta: Cents; key: string; summary: SessionSummary } {
  const stack = heroSeat(session).stack;
  const key = `${session.sessionId}:leave`;
  if (session.table.sng) {
    const won = over(session) === "won";
    const prize = won ? session.table.sng.buyIn * 6 : 0;
    return {
      bankrollDelta: prize,
      key,
      summary: {
        tableName: session.table.name,
        hands: session.handsPlayed,
        won: session.won,
        lost: session.lost,
        net: prize - session.invested,
        placement: session.seats.length,
        prize,
      },
    };
  }
  return {
    bankrollDelta: stack,
    key,
    summary: {
      tableName: session.table.name,
      hands: session.handsPlayed,
      won: session.won,
      lost: session.lost,
      net: stack - session.invested,
    },
  };
}

/** `"won"` when the hero is the only seat left with chips, `"out"` when the hero's stack is zero, else `undefined`
 * (also `undefined` for a cash sitting, which never ends). Busted bots are removed in `advance`, so once the hero is
 * the only seat left every other seat already held chips. */
export function over(session: Session): "won" | "out" | undefined {
  if (!session.table.sng) return undefined;
  if (heroSeat(session).stack === 0) return "out";
  if (session.seats.length === 1) return "won";
  return undefined;
}

/** 1 when won; otherwise one more than the number of seats still holding chips, hero included, which is the seat
 * count itself, since a bust seat is removed the moment it happens. Meaningful only for a tournament. */
export function placement(session: Session): number | undefined {
  return session.table.sng ? session.seats.length : undefined;
}

export function startNextHand(session: Session, seed: number): HandState {
  if (over(session)) throw new Error("the tournament is over");
  if (heroSeat(session).stack === 0) throw new Error("hero has no chips: add chips or leave");
  return startHand({ ...setupFor(session), seed }, seededRng(seed));
}

export interface HandResult {
  session: Session;
  record: SessionHandRecord;
  /** Chips created to refill busted bots. Not an economy; logged so it is never invisible. */
  refills: { seat: number; amount: Cents }[];
}

export function finishHand(session: Session, state: HandState): HandResult {
  if (state.street !== "complete") throw new Error("hand is not complete");
  const started = state.events[0];
  if (started?.type !== "handStarted") throw new Error("missing handStarted event");
  const actual = started.setup;
  // handId names exactly one (session, hand index), so a stale or foreign state can never apply.
  if (actual.handId !== handId(session)) throw new Error("hand does not belong to this session at this point");
  if (actual.seed === undefined) throw new Error("hand has no seed");
  // `resume` folds the record's handComplete stacks; finishHand folds the live seats. They must be one truth.
  const complete = state.events.find((e) => e.type === "handComplete");
  if (!complete) throw new Error("missing handComplete event");
  const stacks = state.seats.map((s) => s.stack);
  if (complete.stacks.length !== stacks.length || complete.stacks.some((stack, i) => stack !== stacks[i])) {
    throw new Error("handComplete stacks disagree with the seat stacks");
  }

  const { session: next, refills } = advance(session, actual, stacks);

  const record: SessionHandRecord = {
    tableId: session.table.id,
    sessionId: session.sessionId,
    handIndex: session.handsPlayed,
    setup: structuredClone(actual),
    seed: actual.seed,
    events: structuredClone(state.events),
  };
  return { session: next, record, refills };
}

/**
 * The post-hand session step, shared by `finishHand` and `resume`: each seat's delta against the setup that actually
 * played, then either a cash table's refill or a tournament's removal of busted bot seats, button and hand count
 * advanced. Money-shaped values come from that setup, never from a session field that could have drifted.
 */
function advance(session: Session, setup: Setup, finalStacks: readonly Cents[]): { session: Session; refills: HandResult["refills"] } {
  if (setup.seats.length !== session.seats.length || finalStacks.length !== session.seats.length) {
    throw new Error("seat count changed during the hand");
  }

  const copy = structuredClone(session);
  let net = 0;
  finalStacks.forEach((stack, index) => {
    const start = setup.seats[index] as SeatSetup;
    const target = copy.seats[index] as SeatSetup;
    if (start.playerId !== target.playerId) throw new Error("seat identity changed during the hand");
    // between start and finish a session stack can only grow (top-up), so the hand cannot have wagered more than it holds
    if (start.stack > target.stack) throw new Error(`seat ${index} started the hand with more than the session holds`);
    const delta = stack - start.stack;
    net += delta;
    target.stack += delta;
    if (target.stack < 0 || !Number.isInteger(target.stack)) throw new Error(`seat ${index} stack went to ${target.stack}`);
    if (index === HERO_SEAT) {
      if (delta > 0) copy.won += 1;
      else if (delta < 0) copy.lost += 1;
    }
  });
  if (net !== 0) throw new Error("hand did not conserve chips");

  const refills: HandResult["refills"] = [];
  if (session.table.sng) {
    // No refill: a bust seat leaves instead. The hero's seat never leaves, so it stays at index 0 whatever else does.
    const buttonPlayerId = (setup.seats[setup.button] as SeatSetup).playerId;
    const playedOrder = copy.seats;
    copy.seats = playedOrder.filter((seat, index) => index === HERO_SEAT || seat.stack > 0);
    copy.button = nextButton(playedOrder, copy.seats.map((s) => s.playerId), buttonPlayerId);
  } else {
    const max = setup.bigBlind * MAX_BUY_IN_BB;
    copy.seats.forEach((seat, index) => {
      if (index !== HERO_SEAT && seat.stack === 0) {
        seat.stack = max;
        refills.push({ seat: index, amount: max });
      }
    });
    copy.button = (setup.button + 1) % SEATS;
  }

  copy.handsPlayed += 1;
  return { session: copy, refills };
}

/**
 * The next remaining seat after the seat that held the button, walking the order the hand was played in and skipping
 * any seat since removed. Guarded by player id, since a removal shifts every index after it.
 */
function nextButton(playedOrder: SeatSetup[], survivorIds: string[], buttonPlayerId: string): number {
  const n = playedOrder.length;
  const start = playedOrder.findIndex((s) => s.playerId === buttonPlayerId);
  if (start === -1) throw new Error("button seat not found");
  for (let step = 1; step <= n; step++) {
    const candidate = playedOrder[(start + step) % n]?.playerId;
    const index = survivorIds.indexOf(candidate as string);
    if (index !== -1) return index;
  }
  throw new Error("no remaining seat for the button");
}

/**
 * The sitting as it stands, rebuilt from the join, the top-ups posted since, and the hands already saved: the joined
 * session with every top-up seated, advanced through the records in order with the same step `finishHand` uses. The
 * records must be exactly this session's contiguous `0..n-1`; anything else is refused rather than folded into a
 * stack. A top-up is additive whatever hand it landed before, so seating them all and folding the hands' deltas gives
 * the right stack. `advance`'s guard (a record starting with more than the session holds) catches a record funded by
 * more chips than the ledger holds, exact to within the top-ups; it does not catch an `adds` array that overstates
 * the ledger, which is why `currentSession` validates the entries it builds one from.
 */
export function resume(
  table: TableConfig,
  sessionId: string,
  heroId: string,
  botIds: string[],
  buyIn: Cents,
  adds: Cents[],
  records: SessionHandRecord[],
): Session {
  let session = seatSession(table, sessionId, heroId, botIds, buyIn);
  for (const amount of adds) {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`top-up amount must be a positive integer, got ${amount}`);
  }
  const added = adds.reduce((total, amount) => total + amount, 0);
  heroSeat(session).stack += added;
  session.invested += added;
  session.moves = adds.length;
  records.forEach((record, index) => {
    if (record.sessionId !== sessionId) throw new Error(`record ${index} belongs to session ${record.sessionId}`);
    if (record.tableId !== table.id) throw new Error(`record ${index} belongs to table ${record.tableId}`);
    if (record.handIndex !== index) throw new Error(`record at position ${index} has hand index ${record.handIndex}`);
    if (record.setup.handId !== `${sessionId}#${index}`) throw new Error(`record ${index} has handId ${String(record.setup.handId)}`);
    const complete = record.events.find((e) => e.type === "handComplete");
    if (!complete) throw new Error(`record ${index} has no handComplete event`);
    session = advance(session, record.setup, complete.stacks).session;
  });
  return session;
}

/** Rebuild the hand from its events alone: deck prefix from the cards dealt, then the recorded actions. */
export function replay(record: HandRecord): HandState {
  const dealt: number[] = [];
  for (const e of record.events) {
    if (e.type === "holeCardsDealt") dealt.push(...e.cards.flat());
    if (e.type === "streetDealt") dealt.push(...e.cards);
  }
  const deck = [...dealt, ...freshDeck().filter((c) => !dealt.includes(c))];
  let state = dealHand(record.setup, deck);
  for (const e of record.events) {
    if (e.type === "action") state = apply(state, e.action, e.thinkMs);
  }
  return state;
}

function setupFor(session: Session): Setup {
  return {
    ...blindsAt(session.table, session.handsPlayed),
    button: session.button,
    seats: structuredClone(session.seats),
    handId: handId(session),
  };
}

function handId(session: Session): string {
  return `${session.sessionId}#${session.handsPlayed}`;
}

function heroSeat(session: Session): SeatSetup {
  const hero = session.seats[HERO_SEAT];
  if (!hero) throw new Error("no hero seat");
  return hero;
}

/** Session ids become ledger key prefixes, so their shape is bounded here: every derived key then fits by construction. */
export function assertSessionId(sessionId: unknown): asserts sessionId is string {
  if (typeof sessionId !== "string" || !/^[\w.-]{1,64}$/.test(sessionId)) throw new Error("sessionId must be 1..64 characters of letters, digits, _ . -");
}

function assertAmount(amount: Cents, bankroll: Cents) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error(`amount must be a positive integer, got ${amount}`);
  if (!Number.isInteger(bankroll) || bankroll < 0) throw new Error(`bad bankroll ${bankroll}`);
  if (amount > bankroll) throw new Error(`amount ${amount} exceeds bankroll ${bankroll}`);
}
