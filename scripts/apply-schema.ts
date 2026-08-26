// Applies src/db/schema.sql to the database named by DATABASE_URL (or TEST_DATABASE_URL with --test). Idempotent.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import postgres from "postgres";

config({ path: ".env.local", quiet: true });
const useTest = process.argv.includes("--test");
const url = process.env[useTest ? "TEST_DATABASE_URL" : "DATABASE_URL"];
if (!url) {
  console.error(`${useTest ? "TEST_DATABASE_URL" : "DATABASE_URL"} is not set`);
  process.exit(1);
}
const sql = postgres(url, { ssl: "require", max: 1 });
const schema = readFileSync(fileURLToPath(new URL("../src/db/schema.sql", import.meta.url)), "utf8");
await sql.unsafe(schema);
const [db] = await sql`select current_database() as name`;
console.log(`schema applied to ${db?.name}`);
await sql.end();
