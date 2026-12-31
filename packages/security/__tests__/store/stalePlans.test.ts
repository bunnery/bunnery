/**
 * The workaround for oven-sh/bun#29484 (fixed in Bun 1.4.4; #1464): before
 * 1.4.4, Bun's Postgres client keeps a prepared statement whose rows a schema
 * change altered, and that read then fails for good with "cached plan must
 * not change result type". A `syncSchema({ alterColumns: true })` that
 * retypes a column hands the store a fresh client.
 *
 * On Bun 1.4.2 and 1.4.3 the read after the sync fails without the
 * workaround; on 1.4.4 and later it passes either way, and the decision table
 * is what is checked.
 */
import type { SchemaChange } from "@bunnery/sql";
import { SQL } from "bun";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { postgresStore, storeTables } from "../../lib/store/index";
import {
  BUN_KEEPS_STALE_PLANS,
  leavesStalePlans,
} from "../../lib/store/stalePlans";
import {
  dropStore,
  freshPrefix,
  POSTGRES_URL,
  postgresAvailable,
} from "./pgBackend";

// Creates tables and indexes on a shared server: see postgres.test.ts.
setDefaultTimeout(30_000);

/** A change of `kind`, applied or not. */
function change(kind: SchemaChange["kind"], applied = true): SchemaChange {
  return {
    kind,
    table: "bun_security_docs",
    target: "revision",
    statement: "",
    reason: "",
    blocking: false,
    applied,
  };
}

describe("leavesStalePlans", () => {
  it("is true only on Postgres, under a Bun that keeps plans, for an applied column change", () => {
    expect(leavesStalePlans("postgres", [change("alter-column")], true)).toBe(
      true,
    );
    expect(leavesStalePlans("postgres", [change("add-column")], true)).toBe(
      true,
    );
    expect(
      leavesStalePlans("postgres", [change("alter-column", false)], true),
    ).toBe(false);
    expect(leavesStalePlans("postgres", [change("create-index")], true)).toBe(
      false,
    );
    expect(leavesStalePlans("sqlite", [change("alter-column")], true)).toBe(
      false,
    );
    expect(leavesStalePlans("postgres", [change("alter-column")], false)).toBe(
      false,
    );
  });

  it("knows which Bun keeps plans: before 1.4.4", () => {
    expect(BUN_KEEPS_STALE_PLANS).toBe(
      Bun.semver.order(Bun.version, "1.4.4") < 0,
    );
  });
});

if (await postgresAvailable()) {
  /** Stores to close, and prefixes to drop, when the case ends. */
  const open: { close: () => unknown }[] = [];
  const prefixes: string[] = [];
  afterEach(async () => {
    for (const item of open.splice(0).reverse()) await item.close();
    for (const prefix of prefixes.splice(0)) await dropStore(prefix);
  });

  describe("postgresStore and a sync that retypes a column", () => {
    it("a read prepared before the sync still answers after it", async () => {
      const prefix = freshPrefix();
      prefixes.push(prefix);
      const first = postgresStore({ url: POSTGRES_URL, prefix });
      await first.connect();
      await first.close();
      // A table whose column has drifted from the type the store declares.
      const raw = new SQL(POSTGRES_URL!);
      try {
        await raw.unsafe(
          `ALTER TABLE ${storeTables(prefix).docs} ALTER COLUMN revision TYPE bigint`,
        );
      } finally {
        await raw.close();
      }

      const store = postgresStore({ url: POSTGRES_URL, prefix, max: 1 });
      open.push(store);
      await store.put("service", "a", { n: 1 }, null);
      // Prepared on the store's client while the column is a bigint.
      expect((await store.get("service", "a"))?.revision).toBe(1);

      const changes = await store.syncSchema!({ alterColumns: true });
      expect(
        changes.some(
          (made) =>
            made.kind === "alter-column" &&
            made.target === "revision" &&
            made.applied,
        ),
      ).toBe(true);
      // The same read, after the retype.
      expect((await store.get("service", "a"))?.revision).toBe(1);
    });
  });
}
