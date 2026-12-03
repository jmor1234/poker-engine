import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The one boundary that matters: the database never reaches the browser bundle, and nothing a caller sends names a
 * user or a stack. Grep assertions, because the shape they guard is a shape, not a behaviour.
 */

const APP = join(import.meta.dirname, "..", "..", "app");

/** Static, type-only, side-effect, dynamic and require forms alike. */
const IMPORTS_DB = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'][^"']*src\/db[/"']/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

function exportedFunctions(source: string): { name: string; params: string; body: string }[] {
  return [...source.matchAll(/export async function (\w+)\(([^)]*)\)([\s\S]*?)(?=\nexport |\n?$)/g)].map((m) => ({
    name: m[1] ?? "",
    params: m[2] ?? "",
    body: m[3] ?? "",
  }));
}

test("the import scan catches every form an import can take", () => {
  const caught = [
    'import { PostgresStore } from "../src/db/postgres-store";',
    'import type { PostgresStore } from "../src/db/postgres-store";',
    'import "../src/db/connect";',
    'const { connect } = await import("../src/db/connect");',
    'export * from "./src/db";',
    'const db = require("../src/db/connect");',
  ];
  for (const line of caught) expect(IMPORTS_DB.test(line)).toBe(true);
  for (const line of ['import { Store } from "../src/store";', '// src/db is loaded lazily']) {
    expect(IMPORTS_DB.test(line)).toBe(false);
  }
});

test("only app/store.ts imports src/db", () => {
  const importers = sources(APP)
    .filter((path) => IMPORTS_DB.test(readFileSync(path, "utf8")))
    .map((path) => relative(APP, path).replaceAll("\\", "/"));
  expect(importers).toEqual(["store.ts"]);
  expect(readFileSync(join(APP, "store.ts"), "utf8")).toMatch(/^import "server-only";/);
});

test("every server action authenticates, and none takes a user id or a session from the caller", () => {
  const files = sources(APP).filter((path) => readFileSync(path, "utf8").includes('"use server"'));
  expect(files.map((path) => relative(APP, path).replaceAll("\\", "/")).sort()).toEqual(["actions.ts", "auth.ts"]);

  let checked = 0;
  for (const path of files) {
    const source = readFileSync(path, "utf8");
    const moduleLevel = source.startsWith('"use server";');
    for (const { name, params, body } of exportedFunctions(source)) {
      // An action is anything a browser can call: an export of a "use server" module, or one with its own directive.
      if (!moduleLevel && !body.includes('"use server"')) continue;
      checked++;
      expect(`${name}: ${params}`).not.toMatch(/userId/);
      expect(`${name}: ${params}`).not.toMatch(/:\s*Session\b/);
      // Sign-up, sign-in, the guest start and sign-out exist to establish a user (or end one), so they cannot demand one.
      if (name === "signIn" || name === "signUp" || name === "playAsGuest" || name === "signOut") continue;
      expect(`${name}: ${body}`).toMatch(/await requireUserId\(\)/);
    }
  }
  expect(checked).toBe(11);
  expect(exportedFunctions(readFileSync(join(APP, "actions.ts"), "utf8")).map((f) => f.name)).toEqual([
    "open",
    "sit",
    "addChips",
    "leave",
    "settle",
    "sessionText",
  ]);
  const auth = exportedFunctions(readFileSync(join(APP, "auth.ts"), "utf8"));
  expect(auth.filter((f) => f.body.includes('"use server"')).map((f) => f.name)).toEqual([
    "signIn",
    "playAsGuest",
    "signUp",
    "keepAccount",
    "signOut",
  ]);
});

test("auth reads a verified token", () => {
  const auth = readFileSync(join(APP, "auth.ts"), "utf8");
  expect(auth).toMatch(/getClaims\(\)/);
  expect(auth).not.toMatch(/getSession/);
  // No redirect target from this side: the confirmation link goes to the project's Site URL, out of a caller's reach.
  expect(auth).not.toMatch(/emailRedirectTo/);
  // Sign-up keeps the session it is handed, so a new account plays at once; an address that is already registered
  // gets its own fixed text, and a project with confirmation switched back on falls through to the notice.
  expect(auth.match(/error=signup/g)).toHaveLength(1);
  expect(auth.match(/error=exists/g)).toHaveLength(1);
  expect(auth).toMatch(/if \(!data\.session\) redirect\("\/\?notice=confirm"\)/);
  // A guest is created only for a browser with no session, and saving one never changes which user it is: the two
  // writes are updates to the signed-in user, never a sign-up or a sign-in as someone else.
  expect(auth).toMatch(/if \(!\(await currentUserId\(\)\)\) \{[\s\S]*?signInAnonymously\(\)/);
  const keep = auth.slice(auth.indexOf("export async function keepAccount"), auth.indexOf("export async function signOut"));
  expect(keep.match(/updateUser\(/g)).toHaveLength(2);
  expect(keep).not.toMatch(/signUp\(|signInWithPassword\(|signInAnonymously\(/);
});
