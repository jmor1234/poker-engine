// Applies src/db/schema.sql. Idempotent.
//   npm run db:schema                  -> TEST_DATABASE_URL, schema public, stamps the marker the test suite requires
//   npm run db:schema:app -- --schema app
//                                      -> DATABASE_URL, the named schema, no marker, refuses public and refuses a
//                                         schema that carries the marker
// The two URLs may name the same database: the schemas are what keep the suite off the app's tables.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { connect, hostOf } from "../src/db/connect.ts";
import { isDesignatedTestDatabase } from "../src/db/test-guard.ts";

config({ path: ".env.local", quiet: true });

const app = process.argv.includes("--app");
const name = app ? "DATABASE_URL" : "TEST_DATABASE_URL";
const url = process.env[name];
if (!url) {
  console.error(`${name} is not set`);
  process.exit(1);
}

let schema = "public";
if (app) {
  schema = process.argv[process.argv.indexOf("--schema") + 1] ?? "";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) {
    console.error("the app target needs --schema <name>, lowercase letters, digits and underscores");
    process.exit(1);
  }
  if (schema === "public") {
    console.error("the app cannot live in public: that schema belongs to the test suite and carries its marker");
    process.exit(1);
  }
}

console.log(`applying schema to ${hostOf(url)} schema ${schema} (${app ? "app target" : "test target"})`);
const sql = connect(url, 1, undefined, schema);
if (app) await sql.unsafe(`create schema if not exists ${schema}`);
// search_path is a request; the server decides. Prove which schema this connection is really in before writing to it.
const current = (await sql`select current_schema() as s`)[0]?.s;
if (current !== schema) {
  console.error(`refusing to apply: asked for schema ${schema}, connection is in ${String(current)}`);
  await sql.end();
  process.exit(1);
}
if (app && (await isDesignatedTestDatabase(sql))) {
  console.error(`schema ${schema} carries test_database_marker: it is armed for truncation and cannot hold the app's tables`);
  await sql.end();
  process.exit(1);
}
await sql.unsafe(readFileSync(fileURLToPath(new URL("../src/db/schema.sql", import.meta.url)), "utf8"));
if (!app) await sql`create table if not exists test_database_marker (designated boolean primary key default true)`;
console.log("done");
await sql.end();
