import "server-only";
import { join } from "node:path";
import type { PostgresStore } from "../src/db/postgres-store";
import type { Store } from "../src/store";

let store: PostgresStore | undefined;

/**
 * The one store in the process. Both the driver and its module are loaded on first use, never at import time: a build
 * collects page data by evaluating the page's whole module graph, and `src/db/connect` resolves a file URL at module
 * scope, which the build worker's globals reject. The CA path is built from the working directory because that
 * module's own default resolves against its module URL, which moves when Next bundles it.
 */
export async function getStore(): Promise<Store> {
  if (!store) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL must be set");
    const { connect } = await import("../src/db/connect");
    const { PostgresStore: Impl } = await import("../src/db/postgres-store");
    store = new Impl(connect(url, 2, join(process.cwd(), "certs", "supabase-ca.crt")));
  }
  return store;
}
