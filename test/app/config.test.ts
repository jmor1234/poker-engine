import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");

test("the dev server's rewrite of tsconfig.json and next-env.d.ts is not checked in", () => {
  // next dev and next build add .next globs to the include list and point next-env.d.ts at .next/dev; both are reverted
  // before a commit, or typecheck comes to depend on gitignored output that a fresh clone does not have.
  const tsconfig = JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8")) as { include: string[] };
  expect(tsconfig.include.filter((p) => p.includes(".next"))).toEqual([]);
  expect(readFileSync(join(ROOT, "next-env.d.ts"), "utf8")).not.toContain(".next/dev/");
});
