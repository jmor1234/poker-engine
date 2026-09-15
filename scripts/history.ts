/**
 * Read past hands and the career table through the store, read only, the way the app would.
 *
 *   npx esbuild scripts/history.ts --bundle --platform=node --format=esm --packages=external --outfile=.history-run.mjs
 *
 * (bundled, because the store uses a TypeScript parameter property the strip-types loader rejects)
 *
 *   node .history-run.mjs                       lists accounts: id prefix, bankroll, sessions, hands
 *   node .history-run.mjs <userId>              the career table (rooms) then the session list with dates
 *   node .history-run.mjs <userId> <sessionId>  every hand of that session, narrated, blank line between hands
 *   node .history-run.mjs <userId> last [n]     the last n closed sessions' hands (default 1)
 *
 * userId may be a prefix; refuses if it matches more than one account. Reads DATABASE_URL from .env.local and reads
 * the app schema.
 */
import { config } from "dotenv";
import { memberOf } from "../src/bots/cast.ts";
import { connect } from "../src/db/connect.ts";
import { PostgresStore } from "../src/db/postgres-store.ts";
import { career, dollars, narrate } from "../src/history.ts";
import { LADDER } from "../src/ladder.ts";
import type { SessionHandRecord } from "../src/table.ts";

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

function tableName(tableId: string): string {
  return LADDER.find((t) => t.id === tableId)?.name ?? tableId;
}

function nameFor(seat: number, playerId: string): string {
  if (seat === 0) return "You";
  try {
    return memberOf(playerId).name;
  } catch {
    return playerId;
  }
}

function namesFor(record: SessionHandRecord): string[] {
  return record.setup.seats.map((s, i) => nameFor(i, s.playerId));
}

async function listAccounts(): Promise<void> {
  const rows = await sql<{ user_id: string; bankroll: string | number }[]>`select user_id, bankroll from accounts order by user_id`;
  for (const row of rows) {
    const entries = await store.entries(row.user_id);
    const sessions = entries.filter((e) => e.key.endsWith(":join")).length;
    const handRows = await sql<{ n: number }[]>`select count(*)::int as n from hands where user_id = ${row.user_id}`;
    console.log(`${row.user_id.slice(0, 8)}  ${dollars(Number(row.bankroll))}  sessions ${sessions}  hands ${handRows[0]?.n ?? 0}`);
  }
}

/** Every session this user has joined, with every one's saved hands, ready for `career`. */
async function sessionsAndRecords(userId: string) {
  const entries = await store.entries(userId);
  const sessionIds = entries.filter((e) => e.key.endsWith(":join")).map((e) => e.key.slice(0, -":join".length));
  const recordsBySession = new Map<string, SessionHandRecord[]>();
  for (const sessionId of sessionIds) recordsBySession.set(sessionId, await store.handsBySession(userId, sessionId));
  return { entries, recordsBySession };
}

async function printCareer(userId: string): Promise<void> {
  const { entries, recordsBySession } = await sessionsAndRecords(userId);
  const { rooms, sessions } = career(entries, recordsBySession);
  for (const room of rooms) {
    console.log(`${tableName(room.tableId)}: ${room.sessions} sessions, ${room.hands} hands, won ${room.won}, lost ${room.lost}, net ${dollars(room.net)}`);
  }
  console.log("");
  for (const s of sessions) {
    const date = new Date(s.startedAt).toISOString().slice(0, 10);
    console.log(`${s.sessionId}  ${tableName(s.tableId)}  ${date}  hands ${s.hands}  won ${s.won}  lost ${s.lost}  net ${dollars(s.net)}${s.open ? "  open" : ""}`);
  }
}

function printHands(records: readonly SessionHandRecord[]): void {
  console.log(records.map((r) => narrate(r, namesFor(r)).join("\n")).join("\n\n"));
}

async function printSession(userId: string, sessionId: string): Promise<void> {
  printHands(await store.handsBySession(userId, sessionId));
}

async function printLast(userId: string, n: number): Promise<void> {
  const { entries, recordsBySession } = await sessionsAndRecords(userId);
  const { sessions } = career(entries, recordsBySession);
  for (const s of sessions.filter((s) => !s.open).slice(-n)) printHands(recordsBySession.get(s.sessionId) ?? []);
}

const [userArg, second, third] = process.argv.slice(2);
if (!userArg) {
  await listAccounts();
} else {
  const userId = await resolveUserId(userArg);
  if (!second) await printCareer(userId);
  else if (second === "last") await printLast(userId, third ? Number(third) : 1);
  else await printSession(userId, second);
}
await sql.end();
