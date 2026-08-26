/** The minimum of `Sql` the guard needs, so it can be unit-tested with a fake. postgres.js's query object is awaitable but not a PromiseLike. */
export interface MarkerQuery {
  (strings: TemplateStringsArray, ...values: unknown[]): unknown;
}

/**
 * True only if `test_database_marker` exists, which only the test-target schema script creates. The name is
 * unqualified on purpose: it resolves through the connection's `search_path`, so a connection into the app's schema
 * is never designated even though `public` carries the marker. That is the invariant that keeps the suite off the
 * app's tables.
 */
export async function isDesignatedTestDatabase(sql: MarkerQuery): Promise<boolean> {
  const rows = (await sql`select to_regclass('test_database_marker') as t`) as readonly { t: unknown }[];
  const t = rows[0]?.t;
  return typeof t === "string" && t.length > 0;
}

/** Throws before any destructive statement can run against an undesignated database. */
export async function assertDesignatedTestDatabase(sql: MarkerQuery): Promise<void> {
  if (!(await isDesignatedTestDatabase(sql))) {
    throw new Error("refusing to truncate: no test_database_marker table; run npm run db:schema against the test database");
  }
}
