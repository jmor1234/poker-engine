/**
 * Read one user's saved hands and print the room-by-room assessment the parent has been running by hand: entry
 * rate and net by room, uncalled bets by street, postflop folds to a hero bet or raise on every street (folds
 * to a hand that actually held the better cards, and folds that would have cost 80%+ of the folder's remaining
 * stack), postflop bets faced and folded to, showdowns reached and won, the over-call check (calls of a hero
 * postflop bet or raise made below pot odds, and how often those callers won anyway), bot preflop re-raises
 * (3-bet or larger: count, median size as a multiple of the previous raise-to, and how often the re-raiser then
 * folded flop or turn to a hero bet without a showdown), and how often the hero called a bot re-raise preflop
 * and for what net. Ends with the five biggest losing hands in the selection, narrated.
 *
 *   npx esbuild scripts/hands-study.ts --bundle --platform=node --format=esm --packages=external --outfile=.hands-study-run.mjs
 *
 * (bundled, because the store uses a TypeScript parameter property the strip-types loader rejects)
 *
 *   node .hands-study-run.mjs <userIdPrefix> [after]
 *
 * `after` is optional: an ISO date-time (hands saved at or after it) or the word `new` (hands with a savedAt at
 * all). With no `after`, every saved hand. `userIdPrefix` may match one account only. Read only, against
 * DATABASE_URL and the app schema; never prints anything from .env.local.
 */
import { config } from "dotenv";
import { evaluateFast } from "../src/bots/evaluate-fast.ts";
import { boardTable, relative } from "../src/bots/range.ts";
import type { Card } from "../src/cards.ts";
import { connect } from "../src/db/connect.ts";
import { PostgresStore } from "../src/db/postgres-store.ts";
import { dollars, narrate, seatNames } from "../src/history.ts";
import { LADDER } from "../src/ladder.ts";
import { HERO_SEAT, type SessionHandRecord } from "../src/table.ts";
import type { Cents, Street } from "../src/types.ts";

config({ path: ".env.local", quiet: true });

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = connect(url, 1, "certs/supabase-ca.crt", "app");
const store = new PostgresStore(sql);

async function resolveUserId(prefix: string): Promise<string> {
  const rows = await sql<{ user_id: string }[]>`select user_id from accounts where user_id like ${`${prefix}%`}`;
  if (rows.length === 0) throw new Error(`no account matches ${prefix}`);
  if (rows.length > 1) throw new Error(`${prefix} matches ${rows.length} accounts: ${rows.map((r) => r.user_id).join(", ")}`);
  return rows[0]!.user_id;
}

/** Every hand this user has saved, across every session, in save order per session. */
async function allRecords(userId: string): Promise<SessionHandRecord[]> {
  const entries = await store.entries(userId);
  const sessionIds = entries.filter((e) => e.key.endsWith(":join")).map((e) => e.key.slice(0, -":join".length));
  const records: SessionHandRecord[] = [];
  for (const sessionId of sessionIds) records.push(...(await store.handsBySession(userId, sessionId)));
  return records;
}

function parseAfter(after: string | undefined): (r: SessionHandRecord) => boolean {
  if (after === undefined) return () => true;
  if (after === "new") return (r) => r.savedAt !== undefined;
  const threshold = Date.parse(after);
  if (Number.isNaN(threshold)) throw new Error(`not a date: ${after}`);
  return (r) => r.savedAt !== undefined && r.savedAt >= threshold;
}

function tableName(tableId: string): string {
  return LADDER.find((t) => t.id === tableId)?.name ?? tableId;
}

function isPostflop(s: Street): s is "flop" | "turn" | "river" {
  return s === "flop" || s === "turn" || s === "river";
}

const POSTFLOP = ["flop", "turn", "river"] as const;
type PostflopStreet = (typeof POSTFLOP)[number];

interface StreetStats {
  bets: number;
  uncalled: number;
}

interface OvercallStats {
  count: number;
  belowOdds: number;
  belowOddsWon: number;
}

interface FoldStats {
  toHero: number;
  foldedBetter: number;
  foldForRest: number;
}

interface ReraiseStats {
  count: number;
  multiples: number[];
  handsWithReraise: number;
  handsFoldedNoShowdown: number;
}

interface RoomStats {
  hands: number;
  entryHands: number;
  netCents: Cents;
  bigLossHands: number;
  streets: Record<PostflopStreet, StreetStats>;
  folds: Record<PostflopStreet, FoldStats>;
  facedBets: number;
  facedFolds: number;
  showdowns: number;
  showdownsWon: number;
  overcalls: Record<PostflopStreet, OvercallStats>;
  botReraise: ReraiseStats;
  heroCalledReraiseHands: number;
  heroCalledReraiseNetCents: Cents;
}

function emptyRoomStats(): RoomStats {
  return {
    hands: 0,
    entryHands: 0,
    netCents: 0,
    bigLossHands: 0,
    streets: { flop: { bets: 0, uncalled: 0 }, turn: { bets: 0, uncalled: 0 }, river: { bets: 0, uncalled: 0 } },
    folds: {
      flop: { toHero: 0, foldedBetter: 0, foldForRest: 0 },
      turn: { toHero: 0, foldedBetter: 0, foldForRest: 0 },
      river: { toHero: 0, foldedBetter: 0, foldForRest: 0 },
    },
    facedBets: 0,
    facedFolds: 0,
    showdowns: 0,
    showdownsWon: 0,
    overcalls: {
      flop: { count: 0, belowOdds: 0, belowOddsWon: 0 },
      turn: { count: 0, belowOdds: 0, belowOddsWon: 0 },
      river: { count: 0, belowOdds: 0, belowOddsWon: 0 },
    },
    botReraise: { count: 0, multiples: [], handsWithReraise: 0, handsFoldedNoShowdown: 0 },
    heroCalledReraiseHands: 0,
    heroCalledReraiseNetCents: 0,
  };
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2 : (sorted[mid] as number);
}

/** Walks one hand's events once, folding its findings into `room`. Returns the hero's net for the hand. */
function analyzeHand(record: SessionHandRecord, room: RoomStats): Cents {
  room.hands += 1;
  const startStack = record.setup.seats[HERO_SEAT]!.stack;
  const complete = record.events.find((e) => e.type === "handComplete");
  if (!complete) throw new Error(`hand ${record.sessionId}#${record.handIndex} has no handComplete event`);
  const endStack = complete.stacks[HERO_SEAT]!;
  const net = endStack - startStack;
  room.netCents += net;
  if (startStack > 0 && (startStack - endStack) / startStack >= 0.9) room.bigLossHands += 1;

  let street: Street = "preflop";
  let board: Card[] = [];
  let holeCards: Card[][] = [];
  let pot: Cents = 0;
  let aggressor: number | undefined;
  let heroFaced = false;
  let heroActed = false;
  const streetLog: Record<PostflopStreet, { seat: number; type: string }[]> = { flop: [], turn: [], river: [] };

  const seatStack: Cents[] = record.setup.seats.map((s) => s.stack);
  let seatStreetCommitted: Cents[] = new Array(record.setup.seats.length).fill(0);
  let preflopRaiseCount = 0;
  let lastRaiseTo: Cents | undefined;
  let lastRaiseIsBotReraise = false;
  const reraiseSeats = new Set<number>();
  let anyBotReraise = false;
  let reraiseFoldedFlopOrTurn = false;
  let heroCalledAnyReraise = false;

  for (const e of record.events) {
    switch (e.type) {
      case "holeCardsDealt":
        holeCards = e.cards;
        break;
      case "blindPosted":
        pot += e.amount;
        seatStack[e.seat] = (seatStack[e.seat] as number) - e.amount;
        seatStreetCommitted[e.seat] = (seatStreetCommitted[e.seat] as number) + e.amount;
        break;
      case "streetDealt":
        street = e.street;
        board = [...board, ...e.cards];
        aggressor = undefined;
        heroFaced = false;
        seatStreetCommitted = new Array(record.setup.seats.length).fill(0);
        break;
      case "action": {
        const { seat, action, amount } = e;
        const type = action.type;

        seatStack[seat] = (seatStack[seat] as number) - amount;
        seatStreetCommitted[seat] = (seatStreetCommitted[seat] as number) + amount;

        if (isPostflop(street)) streetLog[street].push({ seat, type });

        if (seat === HERO_SEAT && (type === "call" || type === "bet" || type === "raise")) heroActed = true;

        if (street !== "preflop" && seat === HERO_SEAT) {
          if (heroFaced) {
            room.facedBets += 1;
            if (type === "fold") room.facedFolds += 1;
          }
          heroFaced = false;
        }

        if (type === "call" && seat !== HERO_SEAT && aggressor === HERO_SEAT && isPostflop(street)) {
          const oc = room.overcalls[street];
          oc.count += 1;
          const callerHole = holeCards[seat] as Card[];
          const potIncludingCall = pot + amount;
          const price = amount / potIncludingCall;
          const ahead = relative(evaluateFast([...callerHole, ...board]), boardTable(board), 1, callerHole);
          if (ahead < price) {
            oc.belowOdds += 1;
            if (record.events.some((ev) => ev.type === "potAwarded" && ev.seat === seat)) oc.belowOddsWon += 1;
          }
        }

        if (type === "fold" && seat !== HERO_SEAT && isPostflop(street) && aggressor === HERO_SEAT) {
          const fs = room.folds[street];
          fs.toHero += 1;
          const folderHole = holeCards[seat] as Card[];
          const heroHole = holeCards[HERO_SEAT] as Card[];
          if (evaluateFast([...folderHole, ...board]) > evaluateFast([...heroHole, ...board])) fs.foldedBetter += 1;
          const callPrice = (seatStreetCommitted[HERO_SEAT] as number) - (seatStreetCommitted[seat] as number);
          const remaining = seatStack[seat] as number;
          if (remaining > 0 && callPrice >= 0.8 * remaining) fs.foldForRest += 1;
          if ((street === "flop" || street === "turn") && reraiseSeats.has(seat)) reraiseFoldedFlopOrTurn = true;
        }

        if (street === "preflop" && action.type === "raise") {
          preflopRaiseCount += 1;
          const to = action.to;
          const isBotReraise = preflopRaiseCount >= 2 && seat !== HERO_SEAT;
          if (isBotReraise) {
            anyBotReraise = true;
            reraiseSeats.add(seat);
            room.botReraise.count += 1;
            if (lastRaiseTo !== undefined && lastRaiseTo > 0) room.botReraise.multiples.push(to / lastRaiseTo);
          }
          lastRaiseIsBotReraise = isBotReraise;
          lastRaiseTo = to;
        }

        if (street === "preflop" && seat === HERO_SEAT && type === "call" && lastRaiseIsBotReraise) {
          heroCalledAnyReraise = true;
        }

        if (type === "bet" || type === "raise") {
          aggressor = seat;
          if (seat === HERO_SEAT && isPostflop(street)) room.streets[street].bets += 1;
          else if (seat !== HERO_SEAT) heroFaced = true;
        }

        pot += amount;
        break;
      }
      case "showdown":
        if (e.hands.some((h) => h.seat === HERO_SEAT)) {
          room.showdowns += 1;
          if (net > 0) room.showdownsWon += 1;
        }
        break;
      default:
        break;
    }
  }

  if (heroActed) room.entryHands += 1;

  if (anyBotReraise) {
    room.botReraise.handsWithReraise += 1;
    const hadShowdown = record.events.some((ev) => ev.type === "showdown");
    if (reraiseFoldedFlopOrTurn && !hadShowdown) room.botReraise.handsFoldedNoShowdown += 1;
  }
  if (heroCalledAnyReraise) {
    room.heroCalledReraiseHands += 1;
    room.heroCalledReraiseNetCents += net;
  }

  for (const st of POSTFLOP) {
    const log = streetLog[st];
    for (let i = 0; i < log.length; i++) {
      const entry = log[i]!;
      if (entry.seat !== HERO_SEAT || (entry.type !== "bet" && entry.type !== "raise")) continue;
      const calledOver = log.slice(i + 1).some((later) => later.seat !== HERO_SEAT && (later.type === "call" || later.type === "raise"));
      if (!calledOver) room.streets[st].uncalled += 1;
    }
  }

  return net;
}

function pct(n: number, d: number): string {
  return d === 0 ? "n/a" : `${((n / d) * 100).toFixed(1)}%`;
}

function printRoom(tableId: string, records: readonly SessionHandRecord[]): void {
  const room = emptyRoomStats();
  for (const r of records) analyzeHand(r, room);

  console.log(`\n${tableName(tableId)}`);
  console.log(
    `  hands ${room.hands}  entry ${pct(room.entryHands, room.hands)}  net ${dollars(room.netCents)}  lost 90%+ of stack ${room.bigLossHands}`,
  );
  for (const st of POSTFLOP) {
    const s = room.streets[st];
    console.log(`  ${st}: bets/raises ${s.bets}, uncalled ${s.uncalled} (${pct(s.uncalled, s.bets)})`);
  }
  for (const st of POSTFLOP) {
    const fs = room.folds[st];
    console.log(
      `  ${st} folds to a hero bet: ${fs.toHero}, folded better ${fs.foldedBetter} (${pct(fs.foldedBetter, fs.toHero)}), fold for the rest ${fs.foldForRest} (${pct(fs.foldForRest, fs.toHero)})`,
    );
  }
  console.log(`  postflop bets faced: ${room.facedBets}, folded ${room.facedFolds} (${pct(room.facedFolds, room.facedBets)})`);
  console.log(`  showdowns reached: ${room.showdowns}, won ${room.showdownsWon} (${pct(room.showdownsWon, room.showdowns)})`);
  let belowOddsTotal = 0;
  let belowOddsWonTotal = 0;
  for (const st of POSTFLOP) {
    const oc = room.overcalls[st];
    belowOddsTotal += oc.belowOdds;
    belowOddsWonTotal += oc.belowOddsWon;
    console.log(`  over-calls ${st}: ${oc.count}, below pot odds ${oc.belowOdds}`);
  }
  console.log(`  below-odds calls the caller went on to win: ${belowOddsWonTotal} of ${belowOddsTotal} (${pct(belowOddsWonTotal, belowOddsTotal)})`);

  const br = room.botReraise;
  const med = median(br.multiples);
  console.log(
    `  bot preflop 3-bets+: ${br.count}, median size ${med === undefined ? "n/a" : `${med.toFixed(2)}x`} previous raise, folded flop/turn to hero without showdown ${br.handsFoldedNoShowdown} of ${br.handsWithReraise} hands`,
  );
  console.log(
    `  hero called a bot preflop 3-bet+: ${room.heroCalledReraiseHands} of ${room.hands} hands, net ${dollars(room.heroCalledReraiseNetCents)}`,
  );
}

function printBiggestLosses(records: readonly SessionHandRecord[]): void {
  const withNet = records.map((r) => {
    const complete = r.events.find((e) => e.type === "handComplete");
    if (!complete) throw new Error(`hand ${r.sessionId}#${r.handIndex} has no handComplete event`);
    const net = complete.stacks[HERO_SEAT]! - r.setup.seats[HERO_SEAT]!.stack;
    return { record: r, net };
  });
  const losers = withNet
    .filter((x) => x.net < 0)
    .sort((a, b) => a.net - b.net)
    .slice(0, 5);
  if (losers.length === 0) return;

  console.log("\nBiggest losses");
  for (const { record, net } of losers) {
    console.log(`\n${tableName(record.tableId)}  ${dollars(net)}`);
    const lines = narrate(record, seatNames(record)).filter(
      (line) => !/^Seat \d+:/.test(line) && !(/^Dealt to /.test(line) && !line.startsWith("Dealt to You:")),
    );
    console.log(lines.join("\n"));
  }
}

function printFootnotes(): void {
  console.log("\n---");
  console.log("uncalled: a hero bet or raise on that street that no other seat later called or raised, so it won the pot outright.");
  console.log(
    "folded better: a fold to a hero postflop bet or raise by a seat whose actual hand on the board as it then stood ranked higher than the hero's.",
  );
  console.log("fold for the rest: a fold to a hero bet or raise where the call would have cost 80% or more of the folder's remaining stack.");
  console.log(
    "below pot odds: a call of a hero postflop bet or raise where the caller's chance to be ahead of a random hand on the board was less than the price the pot offered.",
  );
  console.log("bot 3-bet+: a bot preflop raise made after another preflop raise already stood; size is the new raise-to as a multiple of the previous raise-to.");
}

const [userArg, afterArg] = process.argv.slice(2);
if (!userArg) throw new Error("usage: node .hands-study-run.mjs <userIdPrefix> [after]");
const userId = await resolveUserId(userArg);
const keep = parseAfter(afterArg);
const records = (await allRecords(userId)).filter(keep);

const byRoom = new Map<string, SessionHandRecord[]>();
for (const r of records) byRoom.set(r.tableId, [...(byRoom.get(r.tableId) ?? []), r]);

for (const table of LADDER) {
  const list = byRoom.get(table.id);
  if (list && list.length > 0) printRoom(table.id, list);
}
printBiggestLosses(records);
printFootnotes();
await sql.end();
