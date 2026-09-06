/**
 * Post a one-off chip gift to an account as a ledger entry, through the store like every other movement.
 *
 *   npx esbuild scripts/gift.ts --bundle --platform=node --format=esm --packages=external --outfile=.gift-run.mjs && node .gift-run.mjs <userId> <dollars> gift:<label>
 *
 * (bundled, because the store uses a TypeScript parameter property the strip-types loader rejects)
 *
 * The key makes it idempotent: running it twice with the same key posts once. Reads DATABASE_URL from .env.local
 * and writes to the app schema. Play chips only.
 */
import { config } from "dotenv";
import { giftChips } from "../src/account.ts";
import { connect } from "../src/db/connect.ts";
import { PostgresStore } from "../src/db/postgres-store.ts";

config({ path: ".env.local", quiet: true });

const [userId, dollars, key] = process.argv.slice(2);
if (!userId || !dollars || !key) throw new Error("usage: gift.ts <userId> <dollars> <key>");
const amount = Math.round(Number(dollars) * 100);
if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`bad amount ${dollars}`);

const sql = connect(process.env.DATABASE_URL!, 1, "certs/supabase-ca.crt", "app");
const store = new PostgresStore(sql);
const account = await store.getAccount(userId);
if (!account) throw new Error("no account");
const after = await store.postEntry(account, giftChips(account, amount, key, Date.now()));
console.log(`bankroll ${account.bankroll} -> ${after.bankroll} cents, version ${account.version} -> ${after.version}, key ${key}`);
await sql.end();
