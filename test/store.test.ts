import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryStore } from "../src/store";
import { runStoreContract } from "./store-contract";

runStoreContract("memory", () => new MemoryStore());

test("the package barrel never exports database code", () => {
  expect(readFileSync(join(import.meta.dirname, "..", "src", "index.ts"), "utf8")).not.toMatch(/\.\/db/);
});
