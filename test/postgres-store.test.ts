import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyTableMove, createAccount } from "../src/account";
import { connect } from "../src/db/connect";
import { PostgresStore } from "../src/db/postgres-store";
import { assertDesignatedTestDatabase, isDesignatedTestDatabase } from "../src/db/test-guard";
import { hand, runStoreContract } from "./store-contract";

// Reads TEST_DATABASE_URL, never DATABASE_URL: a test run truncates tables and must only ever hit a designated database.
const url = process.env.TEST_DATABASE_URL;
const strict = process.env.REQUIRE_DB === "1";
const T0 = 1_756_000_000_000;

if (!url) {
  if (strict) throw new Error("TEST_DATABASE_URL is not set and REQUIRE_DB=1");
  describe.skip("postgres store contract (TEST_DATABASE_URL not set, skipping)", () => {
    test("skipped", () => {});
  });
} else {
  const sql = connect(url, 10, undefined, "public");
  const SCHEMA = readFileSync(join(import.meta.dirname, "..", "src", "db", "schema.sql"), "utf8");

  beforeAll(async () => {
    // The marker and the tables must be the same schema's, and it must be the suite's own. Otherwise a truncate
    // authorized by a marker in one schema could land on tables in another.
    expect((await sql`select current_schema() as s`)[0]?.s).toBe("public");
    await assertDesignatedTestDatabase(sql);
    const [row] = await sql`select to_regclass('test_database_marker') as m, to_regclass('accounts') as a`;
    expect(row?.m).toBeTruthy();
    expect(row?.a).toBeTruthy();
    // The schema file is idempotent, so applying it here costs nothing and means a test schema stamped before a
    // column existed never fails the contract suite on a column the code now writes.
    await sql.unsafe(SCHEMA);
  });

  afterAll(async () => {
    await sql.end();
  });

  runStoreContract("postgres", async () => {
    await sql`truncate hands, ledger, accounts`;
    return new PostgresStore(sql);
  });

  describe("postgres specifics", () => {
    beforeEach(async () => {
      await sql`truncate hands, ledger, accounts`;
    });

    test("the schema file re-applies to an existing schema: the column add and the join backfill are idempotent", async () => {
      // A schema as it really was before table_id existed, so the column add is exercised rather than assumed.
      await sql.unsafe("alter table ledger drop column if exists table_id");
      await sql`insert into accounts (user_id, bankroll, version) values ('legacy', 40000, 1)`;
      await sql`insert into ledger (user_id, version, kind, amount, at, key, session_id) values
        ('legacy', 0, 'welcome', 50000, ${T0}, 'welcome', null),
        ('legacy', 1, 'buyIn', -10000, ${T0 + 1}, 'old:join', 'old')`;

      await sql.unsafe(SCHEMA);
      // written by the new code against the re-added column: the second apply must not touch it
      await sql`insert into ledger (user_id, version, kind, amount, at, key, session_id, table_id)
        values ('legacy', 2, 'buyIn', -12000, ${T0 + 2}, 'new:join', 'new', 'backroom')`;
      await sql.unsafe(SCHEMA);

      const [col] = await sql`select data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'ledger' and column_name = 'table_id'`;
      expect(col?.data_type).toBe("text");
      const rows = await sql`select key, table_id from ledger where user_id = 'legacy' order by version`;
      expect(rows.map((r) => [r.key, r.table_id])).toEqual([
        ["welcome", null],
        ["old:join", "kitchen"],
        ["new:join", "backroom"],
      ]);
    });

    test("TLS is verified: a wrong CA is rejected, the pinned one connects", async () => {
      const bogus = join(import.meta.dirname, "..", "node_modules", ".cache-bogus-ca.crt");
      writeFileSync(
        bogus,
        "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ2m6o6p8m0Y3bV3o8b1x0dP1r9swCgYIKoZIzj0EAwIw\n-----END CERTIFICATE-----\n",
      );
      const wrong = connect(url, 1, bogus);
      await expect(wrong`select 1`).rejects.toThrow();
      await wrong.end();
      expect(sql.options.ssl).toMatchObject({ rejectUnauthorized: true });
      expect(String((sql.options.ssl as { ca: string }).ca)).toContain("BEGIN CERTIFICATE");
      expect((await sql`select 1 as ok`)[0]?.ok).toBe(1);
    });

    test("postings really overlap: a held row lock blocks the racing update until release", async () => {
      const store = new PostgresStore(sql);
      await store.postEntry(undefined, createAccount("u1", T0));
      const a = (await store.getAccount("u1"))!;
      let released = 0;
      const holder = sql.begin(async (tx) => {
        await tx`select 1 from accounts where user_id = 'u1' for update`;
        await new Promise((r) => setTimeout(r, 400));
        released = Date.now();
      });
      await new Promise((r) => setTimeout(r, 50));
      const racer = store.postEntry(a, applyTableMove(a, -100, "s1", "k27", T0 + 1)).then(() => Date.now());
      const [finished] = await Promise.all([racer, holder]);
      // the racer's update could not complete until the holder released the row
      expect(finished).toBeGreaterThanOrEqual(released);
      expect((await store.getAccount("u1"))?.bankroll).toBe(49_900);
    });

    test("database constraints reject what the application layer would also reject", async () => {
      await expect(sql`insert into accounts (user_id, bankroll, version) values ('x', -1, 0)`).rejects.toThrow(/check/i);
      await expect(sql`insert into accounts (user_id, bankroll, version) values ('x', 1, -1)`).rejects.toThrow(/check/i);
      await sql`insert into accounts (user_id, bankroll, version) values ('x', 1, 0)`;
      await expect(sql`insert into ledger (user_id, version, kind, amount, at, key) values ('x', 0, 'jackpot', 1, 1, 'k1')`).rejects.toThrow(/check/i);
      await expect(sql`insert into ledger (user_id, version, kind, amount, at, key) values ('nobody', 0, 'bonus', 1, 1, 'k2')`).rejects.toThrow(/foreign key/i);
      await sql`insert into ledger (user_id, version, kind, amount, at, key) values ('x', 0, 'welcome', 1, 1, 'k3')`;
      await expect(sql`insert into ledger (user_id, version, kind, amount, at, key) values ('x', 0, 'bonus', 1, 1, 'k4')`).rejects.toThrow(/duplicate key/i);
    });

    test("a hand saved before saved_at existed reads back with no savedAt, and a re-save of it keeps the column null", async () => {
      const store = new PostgresStore(sql);
      const legacy = hand("u1", "s1", 0);
      await sql`insert into hands (user_id, session_id, hand_index, record) values ('u1', 's1', 0, ${sql.json(legacy as never)})`;
      const [read] = await store.handsBySession("u1", "s1");
      expect(read).toEqual(legacy);
      expect("savedAt" in read!).toBe(false);
      // the same hand offered again is the idempotent no-op, and it does not backfill a time the row never had
      await store.saveHand("u1", legacy, T0);
      expect(await store.handsBySession("u1", "s1")).toEqual([legacy]);
      expect((await sql`select saved_at from hands where user_id = 'u1'`)[0]?.saved_at).toBeNull();
    });

    test("the ledger's (user_id, key) index rejects a second row with the same key", async () => {
      await sql`insert into accounts (user_id, bankroll, version) values ('x', 1, 0)`;
      await sql`insert into ledger (user_id, version, kind, amount, at, key) values ('x', 0, 'welcome', 1, 1, 'same')`;
      await expect(sql`insert into ledger (user_id, version, kind, amount, at, key) values ('x', 1, 'bonus', 1, 1, 'same')`).rejects.toThrow(/duplicate key/i);
    });

    test("a ledger version collision is reported as corruption and the transaction rolls back", async () => {
      const store = new PostgresStore(sql);
      await store.postEntry(undefined, createAccount("u1", T0));
      const a = (await store.getAccount("u1"))!;
      // a row written outside the version protocol
      await sql`insert into ledger (user_id, version, kind, amount, at, key) values ('u1', 1, 'bonus', 1, 1, 'k5')`;
      await expect(store.postEntry(a, applyTableMove(a, -100, "s1", "k28", T0 + 1))).rejects.toThrow(/ledger corruption/);
      expect(await store.getAccount("u1")).toStrictEqual(a);
      expect((await sql`select count(*)::int as n from ledger where user_id = 'u1'`)[0]?.n).toBe(2);
    });

    // The invariant behind the schema split: the app connects into its own schema, so the guard never designates it
    // and the suite can never truncate its tables, even though both connections reach the same database.
    test("the marker check follows search_path: a connection into another schema is not designated", async () => {
      await sql`create schema if not exists app_guard_check`;
      const other = connect(url, 1, undefined, "app_guard_check");
      try {
        expect((await other`select current_schema() as s`)[0]?.s).toBe("app_guard_check");
        expect(await isDesignatedTestDatabase(other)).toBe(false);
        expect(await isDesignatedTestDatabase(sql)).toBe(true);
      } finally {
        await other.end();
        await sql`drop schema if exists app_guard_check cascade`;
      }
    });
  });
}
