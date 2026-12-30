import type { SchemaChange } from "../schemaSync";
import type { SqlAdapter } from "./dialect";

/*
 * A workaround for oven-sh/bun#29484, fixed in Bun 1.4.4. Remove this module
 * and its callers once `engines.bun` is ">=1.4.4"; docs/bun-bugs/ lists it.
 *
 * Bun's Postgres client prepares each statement once per connection and
 * keeps it. When a schema change alters the rows a prepared statement returns
 * (a column added to a table it reads with `SELECT *` or `RETURNING *`, or a
 * column's type changed), Postgres refuses the old statement with "cached
 * plan must not change result type", and before 1.4.4 Bun neither drops the
 * statement nor prepares it again: that query fails on that connection for
 * good. A fresh client is the only way back.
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

/** The warning for a client the caller passed, which the driver cannot reopen. */
export const STALE_PLANS_WARNING =
  'The schema sync added or changed columns on Postgres. On Bun before 1.4.4 a client keeps each statement it prepared, so queries that read those tables fail with "cached plan must not change result type" until the client is opened again. Close the client you passed as `sql` and make the driver again with a new one, or run on Bun 1.4.4 or later.';
