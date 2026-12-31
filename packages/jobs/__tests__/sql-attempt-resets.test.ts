import type { QueueRef } from "../lib/index";
import { join } from "node:path";
import process from "node:process";
import { SQL } from "bun";
import { Database } from "bun:sqlite";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { serializeError } from "@bunnery/common";
import { newToken, SQL_TABLES, SqlDriver } from "../lib/index";
import { takeBooleanParam } from "../lib/shared/connection";
import {
  makeJob,
  makeTmpDir,
  testNamespace,
  UNDER_LOAD_TIMEOUT,
} from "./helpers";

// Database servers: see UNDER_LOAD_TIMEOUT.
setDefaultTimeout(UNDER_LOAD_TIMEOUT);

/**
 * `attempt_resets` on the SQL driver, beyond the shared contract (which holds
 * the count on a synced table): an install whose jobs table predates the
 * column keeps retrying until it syncs, and the sync adds the column as a
 * safe change that a dry run lists first.
 */

/** One engine, with how to reach it. */
interface Engine {
  /** The driver's adapter name. */
  adapter: "sqlite" | "postgres" | "mysql" | "mariadb";
  /** The server URL, or `undefined` when the suite has none configured. */
  url: string | undefined;
}

const ENGINES: Engine[] = [
  { adapter: "sqlite", url: "sqlite" },
  { adapter: "postgres", url: process.env.BUN_JOBS_TEST_POSTGRES_URL },
  { adapter: "mysql", url: process.env.BUN_JOBS_TEST_MYSQL_URL },
  { adapter: "mariadb", url: process.env.BUN_JOBS_TEST_MARIADB_URL },
];

/** Undo steps for what one case made, run as it ends — exact names only. */
const cleanups: (() => Promise<void>)[] = [];
/** Clients opened for raw DDL, closed when the suite ends. */
const clients: SQL[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0, cleanups.length).reverse()) {
    await cleanup().catch(() => undefined);
  }
});

afterAll(async () => {
  await Promise.allSettled(clients.map((client) => client.close()));
});

/** What one case gets: drivers over its own tables, and a DDL statement. */
interface Setup {
  /** The table prefix. */
  prefix: string;
  /** A new driver over the case's tables; closed when the case ends. */
  driver: () => SqlDriver;
  /** Runs one DDL statement the driver has no API for. */
  ddl: (text: string) => Promise<void>;
}

/** Tables of the case's own on `engine`, every one dropped by name after it. */
async function setup(engine: Engine): Promise<Setup> {
  const prefix = `ar_${Math.random().toString(36).slice(2, 8)}_`;

  if (engine.adapter === "sqlite") {
    const tmp = await makeTmpDir("bun-jobs-resets");
    const file = join(tmp.path, "jobs.db");
    const db = new Database(file);
    cleanups.push(async () => {
      db.close();
      await tmp.cleanup();
    });
    return {
      prefix,
      driver: () => {
        const driver = new SqlDriver({
          url: `sqlite://${file}`,
          tablePrefix: prefix,
        });
        cleanups.push(async () => await driver.close());
        return driver;
      },
      ddl: async (text) => {
        db.run(text);
      },
    };
  }

  const { url: bare, value } = takeBooleanParam(
    engine.url!,
    "allowPublicKeyRetrieval",
  );
  const client = new SQL({
    url: bare,
    ...(value === undefined ? {} : { allowPublicKeyRetrieval: value }),
  });
  clients.push(client);
  cleanups.push(async () => {
    for (const table of SQL_TABLES) {
      await client.unsafe(`DROP TABLE IF EXISTS ${prefix}${table}`);
    }
  });
  return {
    prefix,
    driver: () => {
      const driver = new SqlDriver({
        url: engine.url,
        adapter: engine.adapter,
        tablePrefix: prefix,
        notify: false,
      });
      cleanups.push(async () => await driver.close());
      return driver;
    },
    ddl: async (text) => {
      await client.unsafe(text);
    },
  };
}

/** Claims `id` and fails it for good, so a retry can move it. */
async function runAndFail(driver: SqlDriver, q: QueueRef, id: string) {
  const token = newToken();
  const now = Date.now();
  const claimed = await driver.claimJob(q, {
    workerId: "w1",
    token,
    lockMs: 5000,
    now,
  });
  expect(claimed?.id).toBe(id);
  await driver.failJob(
    q,
    id,
    token,
    serializeError(new Error("x")),
    { retry: false, retention: false },
    now,
    1,
  );
}

for (const engine of ENGINES) {
  const name = `attempt_resets on ${engine.adapter}`;
  if (engine.url === undefined) {
    describe.skip(`${name} — SKIPPED: no ${engine.adapter} URL`, () => {
      it("is not configured", () => {});
    });
    continue;
  }

  describe(name, () => {
    it("retries on a table without the column, and a sync adds it", async () => {
      const made = await setup(engine);
      const q: QueueRef = { ns: testNamespace("resets"), queue: "q" };
      const old = made.driver();
      await old.connect();
      // The table an earlier version made: everything but the column.
      await made.ddl(
        `ALTER TABLE ${made.prefix}jobs DROP COLUMN attempt_resets`,
      );

      const driver = made.driver();
      await driver.addJob(q, makeJob({ id: "old", runAt: Date.now() }));
      await runAndFail(driver, q, "old");
      // Not synced: the retry resets the attempts and counts nothing.
      expect(await driver.retryJob(q, "old", true, Date.now())).toBe(true);
      const unsynced = await driver.getJob(q, "old");
      expect(unsynced).toMatchObject({ state: "waiting", attemptsMade: 0 });
      expect(unsynced?.attemptResets).toBeUndefined();

      const plan = await driver.syncSchema({ dryRun: true });
      expect(
        plan.filter((change) => change.target === "attempt_resets"),
      ).toEqual([
        expect.objectContaining({
          kind: "add-column",
          table: `${made.prefix}jobs`,
          blocking: false,
          applied: false,
        }),
      ]);
      const applied = await driver.syncSchema();
      expect(
        applied.filter((change) => change.target === "attempt_resets"),
      ).toEqual([
        expect.objectContaining({ kind: "add-column", applied: true }),
      ]);
      // A sync made, a synced table reports nothing more for the column.
      expect(
        (await driver.syncSchema({ dryRun: true })).filter(
          (change) => change.target === "attempt_resets",
        ),
      ).toEqual([]);

      // Synced: the next reset is counted, the earlier one was not.
      await runAndFail(driver, q, "old");
      expect(await driver.retryJob(q, "old", true, Date.now())).toBe(true);
      expect((await driver.getJob(q, "old"))?.attemptResets).toBe(1);
    });
  });
}
