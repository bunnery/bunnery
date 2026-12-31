import type { SchemaChange, SqlAdapter } from "@bunnery/sql";

/*
 * A workaround for oven-sh/bun#29484, fixed in Bun 1.4.4 (bunnery/bunnery#1464).
 * Remove this module and its caller in `sql.ts` once `engines.bun` is
 * ">=1.4.4"; docs/bun-bugs/ lists it.
 *
 * Bun's Postgres client prepares each statement once per connection and
 * keeps it. When a schema change alters the rows a prepared statement returns
 * (here: a column retyped by `syncSchema({ alterColumns: true })`), Postgres
 * refuses the old statement with "cached plan must not change result type",
 * and before 1.4.4 Bun neither drops it nor prepares it again: that query
 * fails on that connection for good. A fresh client is the only way back.
 */

/** Whether this Bun keeps a Postgres statement's plan after a schema change alters its rows. */
export const BUN_KEEPS_STALE_PLANS: boolean =
  Bun.semver.order(Bun.version, "1.4.4") < 0;

/**
 * Whether the changes a sync made leave the client's prepared statements
 * stale: on Postgres, under a Bun that keeps them, once a column was added
 * or retyped.
 */
export function leavesStalePlans(
  adapter: SqlAdapter,
  changes: readonly SchemaChange[],
  keepsStalePlans: boolean = BUN_KEEPS_STALE_PLANS,
): boolean {
  return (
    keepsStalePlans &&
    adapter === "postgres" &&
    changes.some(
      (change) =>
        change.applied &&
        (change.kind === "add-column" || change.kind === "alter-column"),
    )
  );
}
