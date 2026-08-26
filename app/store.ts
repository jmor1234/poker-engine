import "server-only";
import { join } from "node:path";
import { connect } from "../src/db/connect";
import { PostgresStore } from "../src/db/postgres-store";
import type { Store } from "../src/store";

let store: Store | undefined;

/**
 * The one store in the process, opened on first use so a build needs no database. The CA path is built from the
 * working directory: `connect`'s default resolves against its own module URL, which moves when Next bundles it.
 */
export function getStore(): Store {
  if (!store) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL must be set");
    store = new PostgresStore(connect(url, 2, join(process.cwd(), "certs", "supabase-ca.crt")));
  }
  return store;
}
