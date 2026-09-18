import type { Sql } from "postgres";
import { type Account, assertEpochMs, type EntryKind, type LedgerEntry, type Posting } from "../account.ts";
import { assertHandOwner, assertPostingShape, assertSameEntry, assertSameHand, ConflictError, type SessionTally, type Store, validatePosting } from "../store.ts";
import type { SessionHandRecord } from "../table.ts";

/** Store on Postgres. Server only: never import this from anything the browser can reach. */
export class PostgresStore implements Store {
  constructor(private readonly sql: Sql) {}

  async getAccount(userId: string): Promise<Account | undefined> {
    const rows = await this.sql<AccountRow[]>`select user_id, bankroll, last_bonus_at, version from accounts where user_id = ${userId}`;
    return rows[0] && toAccount(rows[0]);
  }

  async postEntry(expected: Account | undefined, posting: Posting): Promise<Account> {
    assertPostingShape(expected, posting);
    try {
      return await this.postOnce(expected, posting);
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      // A concurrent writer may have applied this very posting (same key) before we could see it: already applied.
      const applied = await this.appliedAccount(this.sql, posting);
      if (applied) return applied;
      throw e;
    }
  }

  /** The stored account if this posting's key is already in the ledger with the same entry; throws if with a different one. */
  private async appliedAccount(sql: Sql, posting: Posting): Promise<Account | undefined> {
    const userId = posting.account.userId;
    const prior = await sql<LedgerRow[]>`select user_id, kind, amount, at, key, session_id, table_id from ledger where user_id = ${userId} and key = ${posting.entry.key}`;
    if (!prior[0]) return undefined;
    assertSameEntry(toEntry(prior[0]), posting.entry);
    const rows = await sql<AccountRow[]>`select user_id, bankroll, last_bonus_at, version from accounts where user_id = ${userId}`;
    return rows[0] && toAccount(rows[0]);
  }

  private postOnce(expected: Account | undefined, posting: Posting): Promise<Account> {
    return this.sql.begin(async (tx) => {
      const applied = await this.appliedAccount(tx as unknown as Sql, posting);
      if (applied) return applied;
      const userId = posting.account.userId;
      const rows = await tx<AccountRow[]>`select user_id, bankroll, last_bonus_at, version from accounts where user_id = ${userId}`;
      const stored = rows[0] && toAccount(rows[0]);
      const next = validatePosting(stored, expected, posting);
      const lastBonusAt = next.lastBonusAt ?? null;
      if (expected === undefined) {
        try {
          await tx`insert into accounts (user_id, bankroll, last_bonus_at, version) values (${next.userId}, ${next.bankroll}, ${lastBonusAt}, ${next.version})`;
        } catch (e) {
          if (isUniqueViolation(e)) throw new ConflictError(`account ${next.userId} already exists`);
          throw e;
        }
      } else {
        const updated = await tx`update accounts set bankroll = ${next.bankroll}, last_bonus_at = ${lastBonusAt}, version = ${next.version}
          where user_id = ${next.userId} and version = ${expected.version}`;
        if (updated.count !== 1) throw new ConflictError(`account ${next.userId} changed`);
      }
      const e = posting.entry;
      try {
        await tx`insert into ledger (user_id, version, kind, amount, at, key, session_id, table_id)
          values (${next.userId}, ${next.version}, ${e.kind}, ${e.amount}, ${e.at}, ${e.key}, ${e.sessionId ?? null}, ${e.tableId ?? null})`;
      } catch (err) {
        // Not a ConflictError: the account row was updated by version, so a ledger row at this version means the
        // ledger was written outside the protocol. Retrying cannot fix it; a caller must not treat it as a lost race.
        if (isUniqueViolation(err)) {
          const which = (err as { constraint_name?: string }).constraint_name ?? "unique constraint";
          throw new Error(`ledger corruption: ${which} rejected version ${next.version} key ${e.key} for ${next.userId}`);
        }
        throw err;
      }
      return next;
    });
  }

  async entries(userId: string): Promise<LedgerEntry[]> {
    const rows = await this.sql<LedgerRow[]>`select user_id, kind, amount, at, key, session_id, table_id from ledger where user_id = ${userId} order by version`;
    return rows.map(toEntry);
  }

  async saveHand(userId: string, record: SessionHandRecord, now: number): Promise<void> {
    assertHandOwner(userId, record);
    assertEpochMs(now);
    // One transaction under READ COMMITTED (Postgres's default, and what the pool uses): the re-read after a
    // do-nothing insert sees the row that caused the conflict.
    await this.sql.begin(async (tx) => {
      const inserted = await tx`insert into hands (user_id, session_id, hand_index, record, saved_at)
        values (${userId}, ${record.sessionId}, ${record.handIndex}, ${tx.json(record as never)}, ${now})
        on conflict (user_id, session_id, hand_index) do nothing`;
      if (inserted.count === 0) {
        const rows = await tx<HandRow[]>`select record, saved_at from hands where user_id = ${userId} and session_id = ${record.sessionId} and hand_index = ${record.handIndex}`;
        if (!rows[0]) throw new Error("hand insert did nothing and no row was found");
        assertSameHand(toRecord(rows[0]), record);
      }
    });
  }

  async handsBySession(userId: string, sessionId: string): Promise<SessionHandRecord[]> {
    const rows = await this.sql<HandRow[]>`select record, saved_at from hands where user_id = ${userId} and session_id = ${sessionId} order by hand_index`;
    return rows.map(toRecord);
  }

  async handsByBot(userId: string, botId: string): Promise<SessionHandRecord[]> {
    const rows = await this.sql<HandRow[]>`select record, saved_at from hands where user_id = ${userId} order by saved_seq`;
    return rows.map(toRecord).filter((r) => r.setup.seats.slice(1).some((s) => s.playerId === botId));
  }

  async tallies(userId: string): Promise<SessionTally[]> {
    // One row per hand's handComplete event (the lateral subselect), then grouped by session: hands is the row
    // count, won/lost count the hero's positive/negative delta, net sums it. A session with no saved hands never
    // appears, since the outer query only sees hands rows.
    const rows = await this.sql<TallyRow[]>`
      select
        h.session_id,
        count(*)::int as hands,
        count(*) filter (where d.delta > 0)::int as won,
        count(*) filter (where d.delta < 0)::int as lost,
        sum(d.delta)::bigint as net
      from hands h,
      lateral (
        select ((e.value -> 'stacks' ->> 0)::bigint - (h.record -> 'setup' -> 'seats' -> 0 ->> 'stack')::bigint) as delta
        from jsonb_array_elements(h.record -> 'events') as e
        where e.value ->> 'type' = 'handComplete'
        limit 1
      ) d
      where h.user_id = ${userId}
      group by h.session_id`;
    return rows.map((r) => ({ sessionId: r.session_id, hands: int(r.hands), won: int(r.won), lost: int(r.lost), net: int(r.net) }));
  }
}

interface AccountRow {
  user_id: string;
  bankroll: string | number;
  last_bonus_at: string | number | null;
  version: string | number;
}
interface LedgerRow {
  user_id: string;
  kind: EntryKind;
  amount: string | number;
  at: string | number;
  key: string;
  session_id: string | null;
  table_id: string | null;
}
interface HandRow {
  record: SessionHandRecord;
  saved_at: string | number | null;
}
interface TallyRow {
  session_id: string;
  hands: string | number;
  won: string | number;
  lost: string | number;
  net: string | number;
}

/** bigint columns arrive as strings; cents and epoch milliseconds fit a safe integer. */
function int(v: string | number): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`column value ${v} is not a safe integer`);
  return n;
}

function toAccount(r: AccountRow): Account {
  const a: Account = { userId: r.user_id, bankroll: int(r.bankroll), version: int(r.version) };
  if (r.last_bonus_at !== null) a.lastBonusAt = int(r.last_bonus_at);
  return a;
}

function toEntry(r: LedgerRow): LedgerEntry {
  const e: LedgerEntry = { userId: r.user_id, kind: r.kind, amount: int(r.amount), at: int(r.at), key: r.key };
  if (r.session_id !== null) e.sessionId = r.session_id;
  if (r.table_id !== null) e.tableId = r.table_id;
  return e;
}

function toRecord(r: HandRow): SessionHandRecord {
  return r.saved_at !== null ? { ...r.record, savedAt: int(r.saved_at) } : r.record;
}

function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "23505";
}
