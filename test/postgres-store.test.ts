import postgres from "postgres";
import { PostgresStore } from "../src/db/postgres-store";
import { runStoreContract } from "./store-contract";

// Reads TEST_DATABASE_URL, never DATABASE_URL: a test run truncates tables and must only ever hit a designated database.
const url = process.env.TEST_DATABASE_URL;
const strict = process.env.REQUIRE_DB === "1";

if (!url) {
  if (strict) throw new Error("TEST_DATABASE_URL is not set and REQUIRE_DB=1");
  describe.skip("postgres store contract (TEST_DATABASE_URL not set, skipping)", () => {
    test("skipped", () => {});
  });
} else {
  const POOL = 10;
  const sql = postgres(url, { ssl: "require", max: POOL });

  beforeAll(async () => {
    const [db] = await sql`select current_database() as name`;
    expect(db?.name, "refusing to truncate an undesignated database").toBe("postgres");
    expect(sql.options.max, "the contract's races need real concurrent connections").toBeGreaterThanOrEqual(8);
  });

  afterAll(async () => {
    await sql.end();
  });

  runStoreContract("postgres", async () => {
    await sql`truncate hands, ledger, accounts`;
    return new PostgresStore(sql);
  });
}
