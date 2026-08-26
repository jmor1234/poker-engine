import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres, { type Sql } from "postgres";

export const CA_PATH = fileURLToPath(new URL("../../certs/supabase-ca.crt", import.meta.url));

/**
 * The one way this package opens a database connection. TLS with the certificate verified against Supabase's CA,
 * which is pinned in the repo: postgres.js's `ssl: "require"` encrypts but does not verify.
 */
export function connect(url: string, max: number, caPath = CA_PATH): Sql {
  let ca: string;
  try {
    ca = readFileSync(caPath, "utf8");
  } catch {
    throw new Error(`missing ${caPath}: download the CA certificate from Supabase (Project Settings, Database, SSL configuration)`);
  }
  // An empty or truncated file would silently fall back to the system root store. Fail closed instead.
  if (!ca.includes("BEGIN CERTIFICATE")) throw new Error(`${caPath} is not a PEM certificate`);
  return postgres(url, { ssl: { ca, rejectUnauthorized: true }, max });
}

export function hostOf(url: string): string {
  return new URL(url).hostname;
}
