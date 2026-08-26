import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The one boundary that matters: the database never reaches the browser bundle, and the user id is never something a
 * caller can send. Grep assertions, because the shape they guard is a shape, not a behaviour.
 */

const APP = join(import.meta.dirname, "..", "..", "app");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const actions = readFileSync(join(APP, "actions.ts"), "utf8");
const exported = [...actions.matchAll(/export async function (\w+)\(([^)]*)\)([\s\S]*?)(?=\nexport |\n?$)/g)];

test("only app/store.ts imports src/db", () => {
  const importers = sources(APP)
    .filter((path) => /from "[^"]*src\/db\//.test(readFileSync(path, "utf8")))
    .map((path) => relative(APP, path).replaceAll("\\", "/"));
  expect(importers).toEqual(["store.ts"]);
  expect(readFileSync(join(APP, "store.ts"), "utf8")).toMatch(/^import "server-only";/);
});

test("every action authenticates and none takes a user id from the caller", () => {
  expect(exported.map(([, name]) => name)).toEqual(["open", "sit", "leave", "settle"]);
  for (const [, name, params, body] of exported) {
    expect(`${name}: ${params}`).not.toMatch(/userId/);
    expect(`${name}: ${body}`).toMatch(/await requireUserId\(\)/);
  }
});
