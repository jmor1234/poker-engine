import { defineConfig } from "vitest/config";
// `npm run test:db`: the database suite must run, never skip.
export default defineConfig({
  test: { globals: true, include: ["test/postgres-store.test.ts"], setupFiles: ["test/setup.ts"], env: { REQUIRE_DB: "1" } },
});
