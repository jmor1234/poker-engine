import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canonical, MemoryStore } from "../src/store";
import { runStoreContract } from "./store-contract";

runStoreContract("memory", () => new MemoryStore());

test("canonical serialization ignores object key order at every depth", () => {
  const a = { z: 1, a: [{ y: 2, x: [{ q: 1, p: 2 }] }], m: null };
  const b = { m: null, a: [{ x: [{ p: 2, q: 1 }], y: 2 }], z: 1 };
  expect(canonical(a)).toBe(canonical(b));
  expect(canonical({ a: [1, 2] })).not.toBe(canonical({ a: [2, 1] }));
  expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }));
});

test("the package barrel never exports database code", () => {
  expect(readFileSync(join(import.meta.dirname, "..", "src", "index.ts"), "utf8")).not.toMatch(/\.\/db/);
});
