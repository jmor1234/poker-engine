import { applyTableMove, createAccount } from "../src/account";
import { connect } from "../src/db/connect";
import { PostgresStore } from "../src/db/postgres-store";
import { ConflictError } from "../src/store";
import { runStoreContract } from "./store-contract";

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
  const sql = connect(url, 10);

  beforeAll(async () => {
    // Only `npm run db:schema` (test target) creates this table. Its absence means this is not a test database.
    const marker = await sql`select to_regclass('test_database_marker') as t`;
    if (!marker[0]?.t) throw new Error("refusing to truncate: no test_database_marker table; run npm run db:schema against the test database");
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

    test("postings really overlap: a held row lock blocks the racing update until release", async () => {
      const store = new PostgresStore(sql);
      await store.postEntry(undefined, createAccount("u1", T0));
      const a = (await store.getAccount("u1"))!;
      const pids = new Set<number>();
      const started = Date.now();
      let released = 0;
      const holder = sql.begin(async (tx) => {
        pids.add((await tx`select pg_backend_pid() as pid`)[0]!.pid);
        await tx`select 1 from accounts where user_id = 'u1' for update`;
        await new Promise((r) => setTimeout(r, 400));
        released = Date.now();
      });
      await new Promise((r) => setTimeout(r, 50));
      pids.add((await sql`select pg_backend_pid() as pid`)[0]!.pid);
      const racer = store.postEntry(a, applyTableMove(a, -100, "s1", T0 + 1)).then(() => Date.now());
      const finished = await racer;
      await holder;
      expect(pids.size).toBe(2);
      expect(finished).toBeGreaterThanOrEqual(released);
      expect(finished - started).toBeGreaterThanOrEqual(400);
      expect((await store.getAccount("u1"))?.bankroll).toBe(49_900);
    });

    test("database constraints reject what the application layer would also reject", async () => {
      await expect(sql`insert into accounts (user_id, bankroll, version) values ('x', -1, 0)`).rejects.toThrow(/check/i);
      await expect(sql`insert into accounts (user_id, bankroll, version) values ('x', 1, -1)`).rejects.toThrow(/check/i);
      await sql`insert into accounts (user_id, bankroll, version) values ('x', 1, 0)`;
      await expect(sql`insert into ledger (user_id, version, kind, amount, at) values ('x', 0, 'jackpot', 1, 1)`).rejects.toThrow(/check/i);
      await expect(sql`insert into ledger (user_id, version, kind, amount, at) values ('nobody', 0, 'bonus', 1, 1)`).rejects.toThrow(/foreign key/i);
      await sql`insert into ledger (user_id, version, kind, amount, at) values ('x', 0, 'welcome', 1, 1)`;
      await expect(sql`insert into ledger (user_id, version, kind, amount, at) values ('x', 0, 'bonus', 1, 1)`).rejects.toThrow(/duplicate key/i);
    });

    test("a ledger key collision surfaces as ConflictError, not a driver error", async () => {
      const store = new PostgresStore(sql);
      await store.postEntry(undefined, createAccount("u1", T0));
      const a = (await store.getAccount("u1"))!;
      // simulate a row written outside the version protocol
      await sql`insert into ledger (user_id, version, kind, amount, at) values ('u1', 1, 'bonus', 1, 1)`;
      await expect(store.postEntry(a, applyTableMove(a, -100, "s1", T0 + 1))).rejects.toBeInstanceOf(ConflictError);
    });
  });
}
