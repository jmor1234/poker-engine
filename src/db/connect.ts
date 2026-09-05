import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres, { type Sql } from "postgres";

/**
 * The one way this package opens a database connection. TLS with the certificate verified against Supabase's CA,
 * which is pinned in the repo: postgres.js's `ssl: "require"` encrypts but does not verify. The default CA path is
 * resolved at call time, not module load: a bundler may hand this module a different URL realm.
 *
 * `schema` sets `search_path` as a startup parameter (postgres.js's `connection` option), so every query on the
 * connection, including the guard's unqualified `to_regclass`, resolves in that schema. Omitted means the server
 * default, `public`, which is where the test suite and its marker live.
 */
export function connect(
  url: string,
  max: number,
  caPath = join(import.meta.dirname, "..", "..", "certs", "supabase-ca.crt"),
  schema?: string,
): Sql {
  let ca: string;
  try {
    ca = readFileSync(caPath, "utf8");
  } catch {
    throw new Error(`missing ${caPath}: download the CA certificate from Supabase (Project Settings, Database, SSL configuration)`);
  }
  // An empty or truncated file would silently fall back to the system root store. Fail closed instead.
  if (!ca.includes("BEGIN CERTIFICATE")) throw new Error(`${caPath} is not a PEM certificate`);
  // A serverless instance is frozen between requests and its idle sockets can be dropped underneath it, so an
  // idle connection is closed after twenty seconds and reopened on the next query rather than erroring once.
  return postgres(url, {
    ssl: { ca, rejectUnauthorized: true },
    max,
    idle_timeout: 20,
    ...(schema ? { connection: { search_path: schema } } : {}),
  });
}

export function hostOf(url: string): string {
  return new URL(url).hostname;
}
