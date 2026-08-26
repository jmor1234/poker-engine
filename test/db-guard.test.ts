import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../src/db/connect";
import { assertDesignatedTestDatabase, isDesignatedTestDatabase, type MarkerQuery } from "../src/db/test-guard";

const fake = (t: unknown): MarkerQuery => async () => [{ t }];

test("the truncate guard refuses everything but a real marker table", async () => {
  expect(await isDesignatedTestDatabase(fake("test_database_marker"))).toBe(true);
  expect(await isDesignatedTestDatabase(fake(null))).toBe(false);
  expect(await isDesignatedTestDatabase(fake(""))).toBe(false);
  expect(await isDesignatedTestDatabase(fake(true))).toBe(false);
  expect(await isDesignatedTestDatabase(async () => [])).toBe(false);
  await expect(assertDesignatedTestDatabase(fake(null))).rejects.toThrow(/refusing to truncate/);
  await expect(assertDesignatedTestDatabase(fake("test_database_marker"))).resolves.toBeUndefined();
});

test("connect fails closed without a real certificate file", () => {
  const url = "postgresql://u:p@localhost:5432/db";
  expect(() => connect(url, 1, join(import.meta.dirname, "does-not-exist.crt"))).toThrow(/missing/);
  const empty = join(import.meta.dirname, "..", "node_modules", ".cache-empty-ca.crt");
  writeFileSync(empty, "");
  expect(() => connect(url, 1, empty)).toThrow(/not a PEM/);
  const sql = connect(url, 1);
  expect(sql.options.ssl).toMatchObject({ rejectUnauthorized: true });
  expect(sql.options.max).toBe(1);
});
