import type { QueueRef } from "../lib/drivers/driver";
import process from "node:process";
import { SQL } from "bun";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { Arrivals } from "../lib/drivers/sql/arrivals";
import { ConfigError, createDriver, SqlDriver } from "../lib/index";
import { makeJob, testNamespace, UNDER_LOAD_TIMEOUT, waitFor } from "./helpers";
import { reachError, reportUnreachable } from "./helpers/backends";
import { driverContract } from "./helpers/driverContract";

// Database servers, processes or bundles: see UNDER_LOAD_TIMEOUT.
setDefaultTimeout(UNDER_LOAD_TIMEOUT);

/**
 * `SqlDriver`'s `schema` option: the tables in a Postgres schema of their own.
 *
 * Before it, the only way to name a schema was a `.` in `tablePrefix` or a
 * `tables` name, which half-worked: the tables were created in the schema
 * (when it existed; connect failed when it did not), but connect and the
 * schema sync look each table up in the catalog by name, so a sync reported
 * every index missing on every run, never saw a missing column, and the job
 * attribution's columns were never confirmed. A `.` is now refused, naming
 * the option.
 *
 * Without a server: the refusals and the channel names. On Postgres
 * (`BUN_JOBS_TEST_POSTGRES_URL`): the driver contract with the option set,
 * then the specifics, each with a negative control: the tables land in the
 * schema; a fresh schema syncs to nothing and a drift built in it is found
 * there alone; two schemas holding the same tables keep their jobs and their
 * `NOTIFY` channels apart; a client the app passes in with a `search_path`
 * naming another schema still works.
 *
 * **Test data**: the run's own schemas (`bun_jobs_test_<pid>_<suffix>`),
 * dropped by exact name, with their tables, at the end; and the one table set
 * this file creates outside them, dropped by exact name.
 */

const URL = process.env.BUN_JOBS_TEST_POSTGRES_URL;

describe("the schema option and qualified names, without a server", () => {
  // Never connected: a closed port, so nothing here reaches a server.
  const offline = "postgres://127.0.0.1:1/none";

  it("refuses a . in tablePrefix, naming the schema option", () => {
    expect(
      () => new SqlDriver({ url: offline, tablePrefix: "jobs.app_" }),
    ).toThrow(
      new ConfigError(
        `The SQL driver's tablePrefix "jobs.app_" contains a ".": a schema-qualified name is not supported, since connect and the schema sync look each table up by its own name. On Postgres, name the schema with the schema option ({ schema: "jobs", tablePrefix: "app_" })`,
      ),
    );
  });

  it("refuses a . in a tables name, on every engine", () => {
    for (const url of [offline, "sqlite://:memory:"]) {
      expect(
        () => new SqlDriver({ url, tables: { jobs: "jobs.bun_jobs" } }),
      ).toThrow(
        `The SQL driver's name for its "jobs" table, "jobs.bun_jobs", contains a "."`,
      );
    }
    // createDriver's config goes through the same constructor.
    expect(() =>
      createDriver({ type: "sql", url: offline, tablePrefix: "a.b_" }),
    ).toThrow(ConfigError);
  });

  it.each([
    ["a dot", "jobs.app"],
    ["a quote", 'jo"bs'],
    ["a leading digit", "1jobs"],
    ["the empty string", ""],
    ["64 characters", "s".repeat(64)],
  ])("refuses a schema with %s", (_what, schema) => {
    expect(() => new SqlDriver({ url: offline, schema })).toThrow(
      new ConfigError(
        `The SQL driver's schema must be an SQL identifier (letters, digits and _, not starting with a digit, at most 63 characters); got ${JSON.stringify(schema)}`,
      ),
    );
  });

  it("refuses a pg_ schema", () => {
    expect(() => new SqlDriver({ url: offline, schema: "PG_jobs" })).toThrow(
      new ConfigError(
        `The SQL driver's schema must not start with pg_, which Postgres keeps for its own schemas; got "PG_jobs"`,
      ),
    );
  });

  it("refuses a schema on MySQL, MariaDB and SQLite", () => {
    expect(
      () => new SqlDriver({ url: "sqlite://:memory:", schema: "jobs" }),
    ).toThrow(
      "The SQL driver's schema option is a Postgres option: SQLite has no schemas",
    );
    for (const url of [
      "mysql://127.0.0.1:1/none",
      "mariadb://127.0.0.1:1/none",
    ]) {
      expect(() => new SqlDriver({ url, schema: "jobs" })).toThrow(
        "The SQL driver's schema option is a Postgres option: MySQL and MariaDB keep the tables in the connection's database, which the URL names",
      );
    }
  });

  it("a queue's NOTIFY channel: unchanged without a schema, its own per schema", () => {
    const sql = new SQL({ url: offline, max: 1 });
    const q: QueueRef = { ns: "ns", queue: "q" };
    const plain = new Arrivals(sql, true).channel(q);
    expect(plain).toBe(`bunjobs_${Bun.hash("ns:q").toString(36)}`);
    expect(new Arrivals(sql, true, undefined).channel(q)).toBe(plain);
    const a = new Arrivals(sql, true, "a").channel(q);
    expect(a).not.toBe(plain);
    expect(a).not.toBe(new Arrivals(sql, true, "b").channel(q));
    expect(a.length).toBeLessThanOrEqual(63);
  });
});

if (URL !== undefined) {
  const error = await reachError({
    type: "sql",
    url: URL,
    adapter: "postgres",
  });
  if (error) {
    reportUnreachable("postgres", "BUN_JOBS_TEST_POSTGRES_URL", error);
  } else {
    registerPostgres(URL);
  }
} else {
  describe.skip("the schema option on Postgres (set BUN_JOBS_TEST_POSTGRES_URL)", () => {
    it("is not configured", () => {});
  });
}

/** Registers the Postgres cases. */
function registerPostgres(url: string): void {
  /** Schemas this run made, dropped by exact name at the end. */
  const schemas = new Set<string>();
  /** A schema name of this run's. */
  const schemaName = (suffix: string): string => {
    const name = `bun_jobs_test_${process.pid}_${suffix}`;
    schemas.add(name);
    return name;
  };
  /** Table prefixes this run used outside a schema, dropped by exact name at the end. */
  const loosePrefixes = new Set<string>();
  /** Drivers and clients to close at the end. */
  const closers: (() => Promise<unknown>)[] = [];
  /** A driver, closed at the end. */
  const make = (options: ConstructorParameters<typeof SqlDriver>[0]) => {
    const driver = new SqlDriver({ url, ...options });
    closers.push(async () => await driver.close());
    return driver;
  };
  const raw = new SQL(url);

  /** `schema.table` of every table whose name starts with `prefix`. */
  const placed = async (prefix: string): Promise<string[]> =>
    (
      await raw.unsafe<{ t: string }[]>(
        "SELECT table_schema || '.' || table_name AS t FROM information_schema.tables WHERE starts_with(table_name, $1) ORDER BY 1",
        [prefix],
      )
    ).map((row) => row.t);

  afterAll(async () => {
    for (const close of closers.reverse()) {
      await close().catch(() => undefined);
    }
    for (const schema of schemas) {
      await raw.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
    for (const prefix of loosePrefixes) {
      const tables = await raw.unsafe<{ t: string }[]>(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND starts_with(table_name, $1)",
        [prefix],
      );
      for (const { t } of tables) {
        // The run's own prefix, with its pid: never another session's.
        await raw.unsafe(`DROP TABLE IF EXISTS "${t}" CASCADE`);
      }
    }
    await raw.close();
  }, 60_000);

  // The contract, in a schema the driver creates.
  const contractSchema = schemaName("contract_s");
  driverContract("postgres (schema)", async () => ({
    driver: new SqlDriver({
      url,
      adapter: "postgres",
      schema: contractSchema,
      tablePrefix: "bun_jobs_test_",
    }),
    unlockActive: async (q, id) => {
      await raw.unsafe(
        `UPDATE "${contractSchema}".bun_jobs_test_jobs SET lock_expires_at = NULL
          WHERE ns = $1 AND queue = $2 AND id = $3`,
        [q.ns, q.queue, id],
      );
    },
  }));

  describe("postgres: the tables in a schema", () => {
    it("creates the missing schema and every table in it, and confirms the attribution columns", async () => {
      const schema = schemaName("place_s");
      const prefix = `bun_jobs_test_${process.pid}_place_`;
      loosePrefixes.add(prefix);
      const driver = make({ schema, tablePrefix: prefix });
      await driver.connect();
      const tables = await placed(prefix);
      expect(tables).toHaveLength(11);
      expect(tables.every((table) => table.startsWith(`${schema}.`))).toBe(
        true,
      );
      expect(driver.capabilities.jobAttribution).toBe(true);
      // A second driver, the schema now existing.
      const again = make({ schema: schema.toUpperCase(), tablePrefix: prefix });
      await again.connect();
      const q = { ns: testNamespace("place"), queue: "q" };
      await driver.addJob(q, makeJob({ id: "j1" }));
      expect((await again.getJob(q, "j1"))?.id).toBe("j1");
      await driver.purge(q.ns);

      // A driver connecting now finds the tables in the schema, so it leaves
      // a missing index to the sync, as on any existing table, rather than
      // building it with a blocking CREATE INDEX on connect.
      const index = `ix_${prefix}jobs_due`;
      await raw.unsafe(`DROP INDEX "${schema}".${index}`);
      const fresh = make({ schema, tablePrefix: prefix });
      await fresh.connect();
      expect(
        (await fresh.syncSchema({ dryRun: true })).map(
          (change) => change.target,
        ),
      ).toEqual([index]);
    });

    it("schema sync: a fresh schema reports nothing; a drift built in it is found there alone", async () => {
      const schema = schemaName("sync_s");
      const prefix = `bun_jobs_test_${process.pid}_sync_`;
      loosePrefixes.add(prefix);
      const inSchema = make({ schema, tablePrefix: prefix });
      // The same names outside the schema, in the connection's search_path.
      const loose = make({ tablePrefix: prefix });
      await inSchema.connect();
      await loose.connect();
      expect(await inSchema.syncSchema({ dryRun: true })).toEqual([]);
      expect(await loose.syncSchema({ dryRun: true })).toEqual([]);

      const index = `ix_${prefix}jobs_due`;
      await raw.unsafe(`DROP INDEX "${schema}".${index}`);
      await raw.unsafe(
        `ALTER TABLE "${schema}".${prefix}jobs DROP COLUMN processed_by_pid`,
      );
      const plan = await inSchema.syncSchema({ dryRun: true });
      expect(
        plan.map((change) => `${change.kind} ${change.target}`).sort(),
      ).toEqual(
        ["add-column processed_by_pid", `create-index ${index}`].sort(),
      );
      expect(
        plan.every((change) => change.statement.includes(`"${schema}".`)),
      ).toBe(true);
      // The copy outside the schema is whole: nothing to do there.
      expect(await loose.syncSchema({ dryRun: true })).toEqual([]);
      expect(
        (await inSchema.syncSchema()).every((change) => change.applied),
      ).toBe(true);
      expect(await inSchema.syncSchema({ dryRun: true })).toEqual([]);
    });

    it("two schemas with the same tables keep their jobs and their NOTIFY channels apart", async () => {
      const a = schemaName("twin_a");
      const b = schemaName("twin_b");
      const prefix = `bun_jobs_test_${process.pid}_twin_`;
      loosePrefixes.add(prefix);
      const driverA = make({ schema: a, tablePrefix: prefix });
      const driverB = make({ schema: b, tablePrefix: prefix });
      await driverA.connect();
      await driverB.connect();
      const q = { ns: testNamespace("twin"), queue: "q" };

      const listener = new SQL({ url, max: 1 });
      closers.push(async () => await listener.close());
      const heard: string[] = [];
      const channelA = new Arrivals(listener, true, a).channel(q);
      const channelB = new Arrivals(listener, true, b).channel(q);
      expect(channelA).not.toBe(channelB);
      const offA = await listener.listen(channelA, () => heard.push("a"));
      const offB = await listener.listen(channelB, () => heard.push("b"));
      closers.push(async () => {
        await offA.unlisten();
        await offB.unlisten();
      });

      await driverA.addJob(q, makeJob({ id: "only-a" }));
      await waitFor(() => heard.includes("a"), {
        timeout: 5_000,
        message: "schema a's insert did not notify its channel",
      });
      await Bun.sleep(200);
      expect(heard).toEqual(["a"]);
      expect((await driverA.getJob(q, "only-a"))?.id).toBe("only-a");
      expect(await driverB.getJob(q, "only-a")).toBeNull();

      // The negative control: an insert in b is heard on b's channel.
      await driverB.addJob(q, makeJob({ id: "only-b" }));
      await waitFor(() => heard.includes("b"), {
        timeout: 5_000,
        message: "schema b's insert did not notify its channel",
      });
      expect(await driverA.getJob(q, "only-b")).toBeNull();
      await driverA.purge(q.ns);
      await driverB.purge(q.ns);
    });

    it("an app's own client whose search_path names another schema", async () => {
      const schema = schemaName("app_s");
      const other = schemaName("app_other");
      const prefix = `bun_jobs_test_${process.pid}_app_`;
      loosePrefixes.add(prefix);
      await raw.unsafe(`CREATE SCHEMA "${other}"`);
      const client = new SQL({
        url,
        max: 2,
        connection: { search_path: other },
      });
      closers.push(async () => await client.close());
      const driver = make({ sql: client, schema, tablePrefix: prefix });
      const q = { ns: testNamespace("app"), queue: "q" };
      await driver.addJob(q, makeJob({ id: "j1", runAt: 0 }));
      const claimed = await driver.claimJob(q, {
        workerId: "w",
        token: "t",
        lockMs: 10_000,
        now: Date.now(),
      });
      expect(claimed?.id).toBe("j1");
      expect(await driver.syncSchema({ dryRun: true })).toEqual([]);
      const tables = await placed(prefix);
      expect(tables).toHaveLength(11);
      expect(tables.every((table) => table.startsWith(`${schema}.`))).toBe(
        true,
      );
      await driver.purge(q.ns);
    });

    it("createDriver passes the schema through, as a runner's child does", async () => {
      const schema = schemaName("config_s");
      const prefix = `bun_jobs_test_${process.pid}_config_`;
      loosePrefixes.add(prefix);
      const driver = createDriver({
        type: "sql",
        url,
        schema,
        tablePrefix: prefix,
      });
      closers.push(async () => await driver.close());
      await driver.connect();
      expect(
        (await placed(prefix)).every((table) => table.startsWith(`${schema}.`)),
      ).toBe(true);
    });
  });
}
