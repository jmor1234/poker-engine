import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { hashOf, seededRng, shuffle } from "../src/rng";

test("same seed gives same sequence", () => {
  const a = seededRng(42), b = seededRng(42);
  for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
});

test("values stay in [0,1) and int(n) in [0,n)", () => {
  const r = seededRng(7);
  for (let i = 0; i < 10000; i++) {
    const x = r.next();
    expect(x >= 0 && x < 1).toBe(true);
    const k = r.int(6);
    expect(k >= 0 && k < 6 && Number.isInteger(k)).toBe(true);
  }
});

test("hashOf matches the published FNV-1a 32-bit test vectors", () => {
  expect(hashOf("")).toBe(0x811c9dc5);
  expect(hashOf("a")).toBe(0xe40c292c);
});

test("shuffle is a permutation and is deterministic", () => {
  const a = shuffle(Array.from({ length: 52 }, (_, i) => i), seededRng(1));
  const b = shuffle(Array.from({ length: 52 }, (_, i) => i), seededRng(1));
  expect(a).toEqual(b);
  expect([...a].sort((x, y) => x - y)).toEqual(Array.from({ length: 52 }, (_, i) => i));
  expect(a).not.toEqual(Array.from({ length: 52 }, (_, i) => i));
});

test("engine source contains no nondeterminism", () => {
  // Reading the clock is what breaks replay; formatting a stored epoch (`new Date(ms)`) does not.
  const banned = /Math\.random|Date\.now|new Date\(\s*\)|\bDate\(\)|performance\.now|\bcrypto\b/;
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  const files = walk(join(import.meta.dirname, "..", "src"));
  expect(files.length).toBeGreaterThanOrEqual(10);
  for (const file of files) {
    expect(readFileSync(file, "utf8"), file).not.toMatch(banned);
  }
});
