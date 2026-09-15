import type { LedgerEntry } from "./account.ts";
import { memberOf } from "./bots/cast.ts";
import { type Card, rank, suit } from "./cards.ts";
import { category } from "./evaluate.ts";
import { LADDER } from "./ladder.ts";
import type { SessionHandRecord } from "./table.ts";
import type { Action, Cents, HandRecord, SeatSetup } from "./types.ts";

const RANK_CHARS = "23456789TJQKA";
const SUIT_GLYPHS = ["♣", "♦", "♥", "♠"];

function cardGlyph(c: Card): string {
  return `${RANK_CHARS[rank(c) - 2]}${SUIT_GLYPHS[suit(c)]}`;
}

/** Dollars with two decimals and thousands separators. The one money formatter this module (and its script) uses. */
export function dollars(amount: Cents): string {
  const negative = amount < 0;
  const abs = Math.abs(amount);
  const wholePart = Math.floor(abs / 100).toLocaleString("en-US");
  const centsPart = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}$${wholePart}.${centsPart}`;
}

function signedDollars(amount: Cents): string {
  return amount >= 0 ? `+${dollars(amount)}` : dollars(amount);
}

/** Base form for the hero ("You"), third person for everyone else. */
function verb(seat: number, base: string, thirdPerson: string): string {
  return seat === 0 ? base : thirdPerson;
}

function actionText(name: string, seat: number, action: Action, amount: Cents): string {
  switch (action.type) {
    case "fold":
      return `${name} ${verb(seat, "fold", "folds")}`;
    case "check":
      return `${name} ${verb(seat, "check", "checks")}`;
    case "call":
      return `${name} ${verb(seat, "call", "calls")} ${dollars(amount)}`;
    case "bet":
      return `${name} ${verb(seat, "bet", "bets")} ${dollars(action.to)}`;
    case "raise":
      return `${name} ${verb(seat, "raise", "raises")} to ${dollars(action.to)}`;
  }
}

function capitalize(s: string): string {
  return s[0]!.toUpperCase() + s.slice(1);
}

/** Epoch ms to the minute, UTC: "2026-09-15 13:57 UTC". Formats a stored number; it never reads the clock. */
function formatSavedAt(savedAt: number): string {
  return `${new Date(savedAt).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Seat 0 is "You"; every other seat is its cast member's name, or the raw id when it is not one. */
export function seatNames(record: SessionHandRecord): string[] {
  return record.setup.seats.map((s, i) => {
    if (i === 0) return "You";
    try {
      return memberOf(s.playerId).name;
    } catch {
      return s.playerId;
    }
  });
}

/** One hand as lines, in the familiar hand-history layout. Every seat's hole cards are shown on purpose. */
export function narrate(record: SessionHandRecord, names: readonly string[]): string[] {
  const table = LADDER.find((t) => t.id === record.tableId);
  const tableName = table?.name ?? record.tableId;
  const { setup } = record;
  const savedAt = record.savedAt !== undefined ? `, ${formatSavedAt(record.savedAt)}` : "";
  const lines: string[] = [
    `Hand ${record.handIndex + 1}, ${tableName} (${dollars(setup.smallBlind)} / ${dollars(setup.bigBlind)}), button seat ${setup.button}${savedAt}`,
    ...setup.seats.map((s, i) => `Seat ${i}: ${names[i]} (${dollars(s.stack)})`),
  ];

  let street: string = "preflop";
  let flushedStreet: string | null = null;
  let board: Card[] = [];
  let streetActions: string[] = [];
  let blindsPosted = 0;
  const potWon = new Map<number, Cents>();

  /** Emits the current street's action line once, on the first flush after it stops collecting actions. */
  const flushStreet = () => {
    if (street === flushedStreet) return;
    if (street === "preflop") lines.push(`Preflop: ${streetActions.join(", ")}`);
    else if (streetActions.length > 0) lines.push(streetActions.join(", "));
    flushedStreet = street;
    streetActions = [];
  };

  for (const e of record.events) {
    switch (e.type) {
      case "handStarted":
        break;
      case "blindPosted": {
        const label = blindsPosted === 0 ? "small blind" : "big blind";
        blindsPosted += 1;
        lines.push(`${names[e.seat]} posts ${label} ${dollars(e.amount)}`);
        break;
      }
      case "holeCardsDealt":
        e.cards.forEach((cards, seat) => {
          lines.push(`Dealt to ${names[seat]}: ${cards.map(cardGlyph).join(" ")}`);
        });
        break;
      case "action":
        streetActions.push(actionText(names[e.seat]!, e.seat, e.action, e.amount));
        break;
      case "streetDealt":
        flushStreet();
        board = [...board, ...e.cards];
        street = e.street;
        lines.push(`${capitalize(street)}: ${board.map(cardGlyph).join(" ")}`);
        break;
      case "uncalledReturned":
        flushStreet();
        lines.push(`Uncalled ${dollars(e.amount)} returned to ${names[e.seat]}`);
        break;
      case "showdown":
        flushStreet();
        lines.push(
          `Showdown: ${e.hands
            .map((h) => `${names[h.seat]} ${verb(h.seat, "show", "shows")} ${h.cards.map(cardGlyph).join(" ")} (${category(h.rank)})`)
            .join(", ")}`,
        );
        break;
      case "potAwarded":
        potWon.set(e.seat, (potWon.get(e.seat) ?? 0) + e.amount);
        break;
      case "handComplete": {
        flushStreet();
        for (const [seat, amount] of potWon) lines.push(`${names[seat]} ${verb(seat, "win", "wins")} pot ${dollars(amount)}`);
        const deltas = e.stacks
          .map((stack, i) => `${names[i]} ${signedDollars(stack - (setup.seats[i] as SeatSetup).stack)}`)
          .filter((_, i) => e.stacks[i] !== (setup.seats[i] as SeatSetup).stack);
        lines.push(`Result: ${deltas.join(", ")}`);
        break;
      }
    }
  }
  return lines;
}

export interface SessionLine {
  sessionId: string;
  tableId: string;
  startedAt: number;
  hands: number;
  won: number;
  lost: number;
  net: Cents;
  open: boolean;
}

export interface RoomLine {
  tableId: string;
  sessions: number;
  hands: number;
  won: number;
  lost: number;
  net: Cents;
}

const JOIN_SUFFIX = ":join";
const LEAVE_SUFFIX = ":leave";

/** Sessions found from the ledger the way `currentSession` does, folded against each one's saved hands. */
export function career(
  ledger: readonly LedgerEntry[],
  recordsBySession: ReadonlyMap<string, readonly HandRecord[]>,
): { sessions: SessionLine[]; rooms: RoomLine[] } {
  const joins = ledger.filter((e) => e.kind === "buyIn" && e.key.endsWith(JOIN_SUFFIX));
  const sessions: SessionLine[] = joins
    .map((join) => {
      const sessionId = join.key.slice(0, -JOIN_SUFFIX.length);
      if (join.tableId === undefined) throw new Error(`join ${join.key} names no table`);
      const entries = ledger.filter((e) => e.key.startsWith(`${sessionId}:`));
      const open = !entries.some((e) => e.key === `${sessionId}${LEAVE_SUFFIX}`);
      const net = entries.reduce((total, e) => total + e.amount, 0);
      const records = recordsBySession.get(sessionId) ?? [];
      let won = 0;
      let lost = 0;
      for (const record of records) {
        const complete = record.events.find((e) => e.type === "handComplete");
        if (!complete) throw new Error(`hand in session ${sessionId} has no handComplete event`);
        const delta = (complete.stacks[0] as number) - (record.setup.seats[0] as SeatSetup).stack;
        if (delta > 0) won += 1;
        else if (delta < 0) lost += 1;
      }
      return { sessionId, tableId: join.tableId, startedAt: join.at, hands: records.length, won, lost, net, open };
    })
    .sort((a, b) => a.startedAt - b.startedAt);

  const rooms: RoomLine[] = LADDER.filter((table) => sessions.some((s) => s.tableId === table.id)).map((table) => {
    const roomSessions = sessions.filter((s) => s.tableId === table.id);
    return {
      tableId: table.id,
      sessions: roomSessions.length,
      hands: roomSessions.reduce((t, s) => t + s.hands, 0),
      won: roomSessions.reduce((t, s) => t + s.won, 0),
      lost: roomSessions.reduce((t, s) => t + s.lost, 0),
      net: roomSessions.filter((s) => !s.open).reduce((t, s) => t + s.net, 0),
    };
  });

  return { sessions, rooms };
}
