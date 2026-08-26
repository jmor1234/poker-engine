import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres, { type Sql } from "postgres";

const CA_PATH = fileURLToPath(new URL("../../certs/supabase-ca.crt", import.meta.url));

/**
 * The one way this package opens a database connection. TLS with the certificate verified against Supabase's CA,
 * which is pinned in the repo: postgres.js's `ssl: "require"` encrypts but does not verify.
 */
export function connect(url: string, max: number): Sql {
  let ca: string;
  try {
    ca = readFileSync(CA_PATH, "utf8");
  } catch {
    throw new Error(`missing ${CA_PATH}: download the CA certificate from Supabase (Project Settings, Database, SSL configuration)`);
  }
  const host = new URL(url).hostname;
  return postgres(url, { ssl: { ca, rejectUnauthorized: true, servername: host }, max });
}

export function hostOf(url: string): string {
  return new URL(url).hostname;
}
