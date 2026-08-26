// Applies src/db/schema.sql. Idempotent.
//   npm run db:schema         -> TEST_DATABASE_URL, and stamps the test-database marker the test suite requires
//   npm run db:schema:prod    -> DATABASE_URL, no marker, host printed first, refuses a database that carries the marker
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { connect, hostOf } from "../src/db/connect.ts";
import { isDesignatedTestDatabase } from "../src/db/test-guard.ts";

config({ path: ".env.local", quiet: true });
const prod = process.argv.includes("--prod");
const name = prod ? "DATABASE_URL" : "TEST_DATABASE_URL";
const url = process.env[name];
if (!url) {
  console.error(`${name} is not set`);
  process.exit(1);
}
if (!prod && url === process.env.DATABASE_URL) {
  console.error("TEST_DATABASE_URL equals DATABASE_URL: refusing to arm the application database for truncation");
  process.exit(1);
}
console.log(`applying schema to ${hostOf(url)} (${prod ? "production target" : "test target"})`);
const sql = connect(url, 1);
if (prod && (await isDesignatedTestDatabase(sql))) {
  console.error("this database carries test_database_marker: it is armed for truncation and cannot be the production target");
  await sql.end();
  process.exit(1);
}
await sql.unsafe(readFileSync(fileURLToPath(new URL("../src/db/schema.sql", import.meta.url)), "utf8"));
if (!prod) await sql`create table if not exists test_database_marker (designated boolean primary key default true)`;
console.log("done");
await sql.end();
