import { type Card, freshDeck } from "./cards.ts";
import { evaluate } from "./evaluate.ts";
import { awardPots, buildPots, refundUncalled } from "./pots.ts";
import { type Rng, shuffle } from "./rng.ts";
import { isLegal, legalActions, seatAt } from "./rules.ts";
import type { Action, Cents, Event, HandState, Seat, Setup, Street } from "./types.ts";

export function startHand(setup: Setup, rng: Rng): HandState {
  return dealHand(setup, shuffle(freshDeck(), rng));
}

/** Start a hand from an explicit deck order. Cards go two per seat in seat order, then the board. */
export function dealHand(setup: Setup, deck: Card[]): HandState {
  validateSetup(setup);
  if (deck.length !== 52 || new Set(deck).size !== 52 || !deck.every((c) => Number.isInteger(c) && c >= 0 && c < 52)) {
    throw new Error("deck must be the 52 cards 0..51 in some order");
  }
  const seats: Seat[] = setup.seats.map((s, index) => ({
    index,
    playerId: s.playerId,
    stack: s.stack,
    streetCommitted: 0,
    handCommitted: 0,
    status: "active",
    holeCards: [deck[2 * index] as number, deck[2 * index + 1] as number],
  }));
  const state: HandState = {
    seats,
    button: setup.button,
    smallBlind: setup.smallBlind,
    bigBlind: setup.bigBlind,
    street: "preflop",
    board: [],
    deck: deck.slice(2 * seats.length),
    toAct: 0,
    currentBet: setup.bigBlind,
    minRaiseIncrement: setup.bigBlind,
    lastFullRaiseTo: setup.bigBlind,
    acted: seats.map(() => false),
    events: [{ type: "handStarted", setup: structuredClone(setup) }],
    actionCount: 0,
  };
  // Heads-up: the button posts the small blind and is the only other seat, so the generic
  // "seat after button, then seat after that" order would hand the button the big blind. Everything
  // downstream (first actor preflop via findNextActor, first actor postflop via nextSeat from the
  // button) already produces the right heads-up order once sb/bb are assigned correctly here.
  const sb = seats.length === 2 ? state.button : nextSeat(state, state.button, () => true);
  const bb = seats.length === 2 ? nextSeat(state, state.button, () => true) : nextSeat(state, sb, () => true);
  postBlind(state, sb, setup.smallBlind);
  postBlind(state, bb, setup.bigBlind);
  state.events.push({ type: "holeCardsDealt", cards: seats.map((s) => [...s.holeCards]) });
  const first = findNextActor(state, bb);
  if (first === undefined) return advanceStreet(state);
  state.toAct = first;
  return state;
}

/** Apply one action and advance to the next decision point or hand end. Throws on an illegal action. */
export function apply(prev: HandState, action: Action, thinkMs?: number): HandState {
  const legal = legalActions(prev);
  if (!isLegal(legal, action)) throw new Error(`illegal action ${JSON.stringify(action)} for seat ${prev.toAct}`);
  const state = structuredClone(prev);
  if (++state.actionCount > actionCap(state)) {
    throw new Error(`action cap exceeded at ${state.actionCount} actions; betting round never closed`);
  }
  const actor = seatAt(state, state.toAct);
  let amount = 0;

  switch (action.type) {
    case "fold":
      actor.status = "folded";
      break;
    case "check":
      break;
    case "call":
      amount = commit(actor, (legal.call as { to: Cents }).to);
      break;
    case "bet":
    case "raise": {
      // Reopening is measured from the last full raise, so successive short all-ins aggregate.
      // The next minimum raise is the size of this raise over the current bet.
      if (action.to - state.lastFullRaiseTo >= state.minRaiseIncrement) {
        state.minRaiseIncrement = Math.max(state.minRaiseIncrement, action.to - state.currentBet);
        state.lastFullRaiseTo = action.to;
        state.acted = state.acted.map(() => false);
      }
      state.currentBet = action.to;
      amount = commit(actor, action.to);
      break;
    }
  }
  state.acted[actor.index] = true;
  const logged: Action = action.type === "bet" || action.type === "raise" ? { type: action.type, to: action.to } : { type: action.type };
  const ev: Event = { type: "action", seat: actor.index, action: logged, amount };
  if (thinkMs !== undefined) ev.thinkMs = thinkMs;
  state.events.push(ev);

  if (state.seats.filter((s) => s.status !== "folded").length === 1) return finish(state);

  const next = findNextActor(state, actor.index);
  if (next !== undefined) {
    state.toAct = next;
    return state;
  }
  return advanceStreet(state);
}

/** Every raise lifts the bet by at least one big blind, so a legal hand cannot exceed this many actions. */
export function actionCap(state: HandState): number {
  const chips = state.seats.reduce((t, s) => t + s.stack + s.handCommitted, 0);
  return Math.min(10_000, 4 * state.seats.length * (2 + Math.ceil(chips / state.bigBlind)));
}

function advanceStreet(state: HandState): HandState {
  const order: Street[] = ["preflop", "flop", "turn", "river"];
  if (state.street === "river") return finish(state);
  const next = order[order.indexOf(state.street) + 1] as Street;
  const cards = state.deck.splice(0, next === "flop" ? 3 : 1);
  state.board.push(...cards);
  state.street = next;
  state.events.push({ type: "streetDealt", street: next, cards });
  for (const s of state.seats) s.streetCommitted = 0;
  state.currentBet = 0;
  state.minRaiseIncrement = state.bigBlind;
  state.lastFullRaiseTo = 0;
  state.acted = state.acted.map(() => false);

  if (state.seats.filter((s) => s.status === "active").length < 2) return advanceStreet(state);
  state.toAct = nextSeat(state, state.button, (s) => s.status === "active");
  return state;
}

function finish(state: HandState): HandState {
  const before = totalChips(state);
  const refund = refundUncalled(state.seats);
  if (refund) state.events.push({ type: "uncalledReturned", seat: refund.seat, amount: refund.amount });
  const contenders = state.seats.filter((s) => s.status !== "folded");
  const strength = new Map<number, number>();
  if (contenders.length > 1) {
    for (const s of contenders) strength.set(s.index, evaluate([...s.holeCards, ...state.board]));
    state.events.push({
      type: "showdown",
      hands: contenders.map((s) => ({ seat: s.index, cards: [...s.holeCards], rank: strength.get(s.index) as number })),
    });
  } else {
    strength.set((contenders[0] as Seat).index, 0);
  }
  const pots = buildPots(state.seats);
  const awards = awardPots(pots, (i) => strength.get(i) ?? -Infinity, state.button, state.seats.length);
  for (const a of awards) {
    const s = seatAt(state, a.seat);
    if (s.status === "folded") throw new Error("award to folded seat");
    s.stack += a.amount;
    state.events.push({ type: "potAwarded", pot: a.pot, seat: a.seat, amount: a.amount });
  }
  const potTotal = pots.reduce((t, p) => t + p.amount, 0);
  const awardTotal = awards.reduce((t, a) => t + a.amount, 0);
  if (potTotal !== awardTotal) throw new Error("awards do not equal pots");
  for (const s of state.seats) {
    s.handCommitted = 0;
    s.streetCommitted = 0;
    if (s.stack < 0 || !Number.isInteger(s.stack)) throw new Error(`bad final stack for seat ${s.index}`);
    if (s.status === "allIn" && s.stack > 0) s.status = "active";
  }
  if (totalChips(state) !== before) throw new Error("chips not conserved");
  state.street = "complete";
  state.events.push({ type: "handComplete", stacks: state.seats.map((s) => s.stack) });
  return state;
}

/** Move chips so the seat's streetCommitted becomes `to` (capped at all-in). Returns chips moved. */
function commit(seat: Seat, to: Cents): Cents {
  const delta = Math.min(to - seat.streetCommitted, seat.stack);
  if (delta < 0) throw new Error("negative commit");
  seat.stack -= delta;
  seat.streetCommitted += delta;
  seat.handCommitted += delta;
  if (seat.stack === 0) seat.status = "allIn";
  return delta;
}

function postBlind(state: HandState, seat: number, blind: Cents) {
  const s = seatAt(state, seat);
  const amount = commit(s, blind);
  state.events.push({ type: "blindPosted", seat, amount });
}

function findNextActor(state: HandState, from: number): number | undefined {
  const n = state.seats.length;
  for (let k = 1; k <= n; k++) {
    const s = seatAt(state, (from + k) % n);
    if (s.status === "active" && (!state.acted[s.index] || s.streetCommitted < state.currentBet)) return s.index;
  }
  return undefined;
}

function nextSeat(state: HandState, from: number, ok: (s: Seat) => boolean): number {
  const n = state.seats.length;
  for (let k = 1; k <= n; k++) {
    const s = seatAt(state, (from + k) % n);
    if (ok(s)) return s.index;
  }
  throw new Error("no eligible seat");
}

function totalChips(state: HandState): Cents {
  return state.seats.reduce((t, s) => t + s.stack + s.handCommitted, 0);
}

function validateSetup(setup: Setup) {
  const n = setup.seats.length;
  if (n < 2 || n > 6) throw new Error(`need 2..6 seats, got ${n}`);
  if (!Number.isInteger(setup.button) || setup.button < 0 || setup.button >= n) throw new Error("bad button");
  for (const v of [setup.smallBlind, setup.bigBlind]) if (!Number.isInteger(v) || v <= 0) throw new Error("bad blind");
  if (setup.smallBlind > setup.bigBlind) throw new Error("small blind exceeds big blind");
  for (const s of setup.seats) if (!Number.isInteger(s.stack) || s.stack <= 0) throw new Error(`bad stack for ${s.playerId}`);
  if (new Set(setup.seats.map((s) => s.playerId)).size !== n) throw new Error("duplicate playerId");
}
