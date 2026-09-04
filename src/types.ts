import type { Card } from "./cards.ts";
import type { HandRank } from "./evaluate.ts";

/** All money is integer cents. */
export type Cents = number;

export interface SeatSetup {
  playerId: string;
  stack: Cents;
}

/** Everything needed to start a hand. Every listed seat is dealt in and must have chips. */
export interface Setup {
  smallBlind: Cents;
  bigBlind: Cents;
  button: number;
  seats: SeatSetup[];
  /** Opaque to the engine, preserved in the handStarted event. The table layer uses it to bind a hand to its sitting. */
  handId?: string;
  /** Opaque to the engine. The seed the caller shuffled with, kept for debugging. */
  seed?: number;
}

export type SeatStatus = "active" | "folded" | "allIn";

export interface Seat {
  index: number;
  playerId: string;
  stack: Cents;
  streetCommitted: Cents;
  handCommitted: Cents;
  status: SeatStatus;
  holeCards: [Card, Card];
}

export type Street = "preflop" | "flop" | "turn" | "river" | "complete";

export type Action =
  | { type: "fold" }
  | { type: "check" }
  | { type: "call" }
  | { type: "bet"; to: Cents }
  | { type: "raise"; to: Cents };

/** What the actor may do. Bet and raise amounts are totals for the street, not deltas. */
export interface LegalActions {
  fold: boolean;
  check: boolean;
  call?: { to: Cents };
  bet?: { min: Cents; max: Cents };
  raise?: { min: Cents; max: Cents };
}

export interface ShowdownHand {
  seat: number;
  cards: [Card, Card];
  rank: HandRank;
}

export type Event =
  | { type: "handStarted"; setup: Setup }
  | { type: "blindPosted"; seat: number; amount: Cents }
  | { type: "holeCardsDealt"; cards: [Card, Card][] }
  | { type: "action"; seat: number; action: Action; amount: Cents; thinkMs?: number }
  | { type: "streetDealt"; street: Street; cards: Card[] }
  | { type: "uncalledReturned"; seat: number; amount: Cents }
  | { type: "showdown"; hands: ShowdownHand[] }
  | { type: "potAwarded"; pot: number; seat: number; amount: Cents }
  | { type: "handComplete"; stacks: Cents[] };

export interface HandState {
  seats: Seat[];
  button: number;
  smallBlind: Cents;
  bigBlind: Cents;
  street: Street;
  board: Card[];
  deck: Card[];
  toAct: number;
  currentBet: Cents;
  minRaiseIncrement: Cents;
  /** Bet level at the last full raise this street. Short all-ins that together reach a full raise reopen action. */
  lastFullRaiseTo: Cents;
  /** Seat has acted since the last full raise this street. */
  acted: boolean[];
  events: Event[];
  actionCount: number;
}

export interface HandRecord {
  setup: Setup;
  seed: number;
  events: Event[];
}

/** What a player at the table can see. No deck, no other hole cards. */
export interface PublicSeat {
  index: number;
  playerId: string;
  stack: Cents;
  streetCommitted: Cents;
  handCommitted: Cents;
  status: SeatStatus;
}

export interface PlayerView {
  seat: number;
  holeCards: [Card, Card];
  board: Card[];
  street: Street;
  seats: PublicSeat[];
  button: number;
  bigBlind: Cents;
  pot: Cents;
  currentBet: Cents;
  /**
   * The seat of the last bet or raise on the street being played, and `undefined` when no bet has been
   * made this street: an unopened or limped preflop pot, or a postflop street nobody has bet. Blinds
   * are not aggression.
   */
  aggressor: number | undefined;
  /** Bets and raises made this hand by each seat, on every street, preflop included. Blinds are not bets. */
  bets: number[];
  legal: LegalActions;
}
