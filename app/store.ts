import "server-only";
import { join } from "node:path";
import type { Store } from "../src/store";

// Kept on globalThis so the dev server's module reloads do not start a second store beside the first.
const held = globalThis as typeof globalThis & { pokerStore?: Promise<Store> };

/**
 * The one store in the process. The promise is memoized, not its value, so two concurrent first calls build one store.
 * Both the driver and its module are loaded on first use, never at import time: a build collects page data by
 * evaluating the page's whole module graph, and `src/db/connect` resolves a file URL at module scope, which the build
 * worker's globals reject. The CA path is built from the working directory because that module's own default resolves
 * against its module URL, which moves when Next bundles it.
 */
export function getStore(): Promise<Store> {
  if (!held.pokerStore) {
    held.pokerStore = build().catch((e: unknown) => {
      delete held.pokerStore;
      throw e;
    });
  }
  return held.pokerStore;
}

const POOL_MAX = 2;
/** The app's tables live here, never in `public`: that schema is the test suite's and every run truncates it. */
const SCHEMA = "app";

async function build(): Promise<Store> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    // A clone with no database still plays: the dev server keeps accounts and hands in memory and forgets them when it
    // stops. A deployment never takes this path, or it would lose every bankroll on each restart without saying so.
    if (process.env.NODE_ENV === "production") throw new Error("DATABASE_URL must be set");
    const { MemoryStore } = await import("../src/store");
    console.warn("DATABASE_URL is not set: using the in-memory store. Nothing is saved when this server stops.");
    return new MemoryStore();
  }
  const { connect } = await import("../src/db/connect");
  const { PostgresStore } = await import("../src/db/postgres-store");
  const { isDesignatedTestDatabase } = await import("../src/db/test-guard");
  const sql = connect(url, POOL_MAX, join(process.cwd(), "certs", "supabase-ca.crt"), SCHEMA);
  // search_path is a request, not a guarantee: a server that ignored or overrode it would land the app in `public`,
  // which the test suite truncates. Prove where we are before anything reads or writes.
  try {
    const schema = (await sql`select current_schema() as s`)[0]?.s;
    if (schema !== SCHEMA) throw new Error(`expected to be in schema ${SCHEMA}, connection is in ${String(schema)}`);
    if (await isDesignatedTestDatabase(sql)) {
      throw new Error(`schema ${SCHEMA} carries test_database_marker: it is armed for truncation and cannot hold the app's tables`);
    }
  } catch (e) {
    await sql.end();
    throw e;
  }
  return new PostgresStore(sql);
}
