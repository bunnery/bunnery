import type { SchemaChange } from "../lib/index";
import process from "node:process";
import { createTestLogger } from "@bunnery/common";
import { SQL } from "bun";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { SQL_TABLES, SqlDriver } from "../lib/index";
import { Arrivals } from "../lib/drivers/sql/arrivals";
import {
  BUN_KEEPS_STALE_PLANS,
  leavesStalePlans,
  STALE_PLANS_WARNING,
} from "../lib/drivers/sql/stalePlans";
import { makeJob, testNamespace, UNDER_LOAD_TIMEOUT } from "./helpers";

// Database servers: see UNDER_LOAD_TIMEOUT.
setDefaultTimeout(UNDER_LOAD_TIMEOUT);

/**
 * The workaround for oven-sh/bun#29484 (fixed in Bun 1.4.4): before 1.4.4,
 * Bun's Postgres client keeps a prepared statement whose rows a schema change
 * altered, and that query then fails on that connection for good with
 * "cached plan must not change result type". After a sync that added or
 * retyped a column, the driver opens a fresh client (and moves its LISTEN
 * channels to it), or warns about a client the caller passed.
 *
 * On Bun 1.4.2 and 1.4.3, the first case fails without the workaround; on
 * 1.4.4 and later it passes either way, and the decision table and the
 * channel move are what is checked.
 */

const POSTGRES_URL = process.env.BUN_JOBS_TEST_POSTGRES_URL;

/** Undo steps for what one case made, run as it ends — exact names only. */
const cleanups: (() => Promise<void>)[] = [];
/** Clients opened for raw statements, closed when the suite ends. */
const clients: SQL[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0, cleanups.length).reverse()) {
    await cleanup().catch(() => undefined);
  }
});

afterAll(async () => {
  await Promise.allSettled(clients.map((client) => client.close()));
});

/** A change of `kind`, applied or not. */
function change(kind: SchemaChange["kind"], applied = true): SchemaChange {
  return {
    kind,
    table: "bun_jobs_jobs",
    target: "attempt_resets",
    statement: "",
    reason: "",
    blocking: false,
    applied,
  };
}

describe("leavesStalePlans", () => {
  it("is true only on Postgres, under a Bun that keeps plans, for an applied column change", () => {
    expect(leavesStalePlans("postgres", [change("add-column")], true)).toBe(
      true,
    );
    expect(leavesStalePlans("postgres", [change("alter-column")], true)).toBe(
      true,
    );
    expect(
      leavesStalePlans("postgres", [change("add-column", false)], true),
      "a change only reported",
    ).toBe(false);
    expect(
      leavesStalePlans(
        "postgres",
        [change("create-index"), change("drop-index")],
        true,
      ),
      "index changes leave every statement's rows as they were",
    ).toBe(false);
    for (const adapter of ["mysql", "mariadb", "sqlite"] as const) {
      expect(leavesStalePlans(adapter, [change("add-column")], true)).toBe(
        false,
      );
    }
    expect(
      leavesStalePlans("postgres", [change("add-column")], false),
      "a Bun that prepares again",
    ).toBe(false);
  });

  it("knows which Bun keeps plans: before 1.4.4", () => {
    expect(BUN_KEEPS_STALE_PLANS).toBe(
      Bun.semver.order(Bun.version, "1.4.4") < 0,
    );
  });
});

/** A raw client on the test server. */
function rawClient(url: string): SQL {
  const client = new SQL({ url });
  clients.push(client);
  return client;
}

/** A driver over tables of the case's own, dropped by name after it. */
function tablesFor(url: string): { prefix: string; raw: SQL } {
  const prefix = `sp_${Math.random().toString(36).slice(2, 8)}_`;
  const raw = rawClient(url);
  cleanups.push(async () => {
    for (const table of SQL_TABLES) {
      await raw.unsafe(`DROP TABLE IF EXISTS ${prefix}${table}`);
    }
  });
  return { prefix, raw };
}

if (POSTGRES_URL === undefined) {
  describe.skip("stale plans on postgres — SKIPPED: no postgres URL", () => {
    it("is not configured", () => {});
  });
} else {
  const url = POSTGRES_URL;

  describe("stale plans on postgres", () => {
    it("a read prepared before a sync that adds a column still answers after it", async () => {
      const { prefix, raw } = tablesFor(url);
      const driver = new SqlDriver({ url, tablePrefix: prefix, notify: false });
      cleanups.push(async () => await driver.close());
      const q = { ns: testNamespace("stale"), queue: "q" };
      await driver.connect();
      await raw.unsafe(`ALTER TABLE ${prefix}jobs DROP COLUMN attempt_resets`);

      await driver.addJob(q, makeJob({ id: "j1", runAt: Date.now() }));
      // Prepared on the driver's client while the table lacks the column.
      expect((await driver.getJob(q, "j1"))?.id).toBe("j1");

      const applied = await driver.syncSchema();
      expect(
        applied.some(
          (made) => made.target === "attempt_resets" && made.applied,
        ),
      ).toBe(true);
      // The same read, after the column came back.
      expect((await driver.getJob(q, "j1"))?.id).toBe("j1");
    });

    it("a client the caller passed is kept, and warned about only where Bun keeps plans", async () => {
      const { prefix, raw } = tablesFor(url);
      const sql = rawClient(url);
      const { logger, events } = createTestLogger();
      const driver = new SqlDriver({
        adapter: "postgres",
        sql,
        tablePrefix: prefix,
        notify: false,
        logger,
      });
      const q = { ns: testNamespace("stale"), queue: "q" };
      await driver.connect();
      await raw.unsafe(`ALTER TABLE ${prefix}jobs DROP COLUMN attempt_resets`);
      await driver.syncSchema();
      await raw.unsafe(`ALTER TABLE ${prefix}jobs DROP COLUMN attempt_resets`);
      await driver.syncSchema();
      await driver.addJob(q, makeJob({ id: "j1", runAt: Date.now() }));

      const warnings = events.filter(
        (event) => event.message === STALE_PLANS_WARNING,
      );
      expect(
        warnings,
        "once per driver, and only on Bun before 1.4.4",
      ).toHaveLength(BUN_KEEPS_STALE_PLANS ? 1 : 0);
      await driver.close();
      expect(
        await sql.unsafe<{ one: number }[]>("SELECT 1 AS one"),
        "the caller's client is not closed",
      ).toEqual([{ one: 1 }]);
    });

    it("Arrivals.rebind moves a listened channel to the new client", async () => {
      const first = rawClient(url);
      const second = rawClient(url);
      const arrivals = new Arrivals(first, true);
      cleanups.push(async () => await arrivals.close());
      const q = { ns: testNamespace("stale"), queue: "q" };
      const channel = arrivals.channel(q);

      // Registers the channel, then waits on it briefly.
      expect(await arrivals.wait(q, 50)).toBe(false);

      await arrivals.rebind(second);
      await first.close();

      const arrived = arrivals.wait(q, 5000);
      await Bun.sleep(50);
      await rawClient(url).unsafe("SELECT pg_notify($1, '')", [channel]);
      expect(await arrived, "woken through the new client").toBe(true);
    });
  });
}
