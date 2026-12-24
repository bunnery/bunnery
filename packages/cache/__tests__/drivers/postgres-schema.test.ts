/**
 * `postgresDriver({ schema })`: the tables in a Postgres schema of their own,
 * on the server `BUN_CACHE_TEST_POSTGRES_URL` (or `BUN_JOBS_TEST_POSTGRES_URL`)
 * names. The conformance kit with the option set (its two-process pass
 * included), then the specifics, each with its negative control: the tables
 * land in the schema and nowhere else; two stores with the same table names
 * in two schemas keep their data, their bus channel and their messages apart,
 * where two drivers on one schema share them; a client the app passes in
 * with a `search_path` that does not name the schema still works; a fresh
 * schema syncs to nothing, and a drift built in it is found there alone.
 *
 * Test data: the run's own schemas (`bun_cache_test_<pid>_sch<suffix>s`),
 * dropped by exact name, with their tables, at the end; and the one table
 * set this file creates outside them, dropped by name.
 */
import { SQL } from "bun";
import { afterAll, describe, expect, test } from "bun:test";
import type { RouterHandler } from "@bunnery/common";
import { BunRouter } from "@bunnery/common";
import type {
  BusMessage,
  CacheBus,
  CacheDriver,
  StoredEntry,
} from "../../lib/index";
import { createCache, pgBus, postgresDriver } from "../../lib/index";
import type { PostgresCacheDriver } from "../../lib/drivers/postgres";
import { runCacheDriverConformance } from "../../lib/testing/index";
import { cacheThrottleStore } from "../../lib/throttle/index";
import {
  dropTables,
  rawClient,
  reachError,
  runPrefix,
  sqlBackends,
  sqlRawDump,
} from "./backends";
import { reportNotConfigured, reportUnreachable } from "./sqlSuite";

/** An entry for the specifics. */
function entry(key: string, bytes: number[], tags: string[] = []): StoredEntry {
  return { key, value: new Uint8Array(bytes), expiresAt: null, tags };
}

/** Waits until `condition` holds, checking every 10 ms; throws after `timeoutMs`. */
async function waitFor(
  what: string,
  condition: () => boolean,
  timeoutMs = 3_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for: ${what}`);
    }
    await Bun.sleep(10);
  }
}

describe("postgresDriver's schema option, without a server", () => {
  // `port: 1`: nothing listens there, and nothing here connects.
  const offline = { connection: { host: "127.0.0.1", port: 1 } };

  test.each([
    ["a dot", "cache.app"],
    ["a quote", 'ca"che'],
    ["a leading digit", "1cache"],
    ["the empty string", ""],
    ["64 characters", "s".repeat(64)],
    ["a space", "my cache"],
  ])("refuses a schema with %s", (_what, schema) => {
    expect(() => postgresDriver({ ...offline, schema })).toThrow(
      new TypeError(
        `postgresDriver: schema must be an SQL identifier (letters, digits and _, not starting with a digit, at most 63 characters); got ${JSON.stringify(schema)}`,
      ),
    );
  });

  test("refuses a pg_ schema, which Postgres keeps for its own", () => {
    expect(() => postgresDriver({ ...offline, schema: "Pg_cache" })).toThrow(
      new TypeError(
        `postgresDriver: schema must not start with pg_, which Postgres keeps for its own schemas; got "Pg_cache"`,
      ),
    );
  });

  test("the channel: unchanged without a schema, and its own per schema, folded", () => {
    const plain = postgresDriver(offline) as PostgresCacheDriver;
    const named = postgresDriver({
      ...offline,
      schema: undefined,
    }) as PostgresCacheDriver;
    const a = postgresDriver({
      ...offline,
      schema: "a",
    }) as PostgresCacheDriver;
    const b = postgresDriver({
      ...offline,
      schema: "b",
    }) as PostgresCacheDriver;
    const upper = postgresDriver({
      ...offline,
      schema: "A",
    }) as PostgresCacheDriver;
    // What every earlier version derived: `bun_cache_` + a hash of the table names.
    expect(plain.channel).toBe(
      `bun_cache_${Bun.hash(
        ["entries", "tags", "stamps", "locks"]
          .map((table) => `bun_cache_${table}`)
          .join(","),
      ).toString(36)}`,
    );
    expect(named.channel).toBe(plain.channel);
    expect(a.channel).not.toBe(plain.channel);
    expect(a.channel).not.toBe(b.channel);
    expect(upper.channel).toBe(a.channel);
  });

  test("pgBus({ schema }): the channel of a driver with the same schema, prefix and tables", async () => {
    const busOf = (options: Parameters<typeof pgBus>[0] & object) =>
      pgBus({ ...offline, ...options }) as CacheBus & { channel: string };
    const driverOf = (options: Parameters<typeof postgresDriver>[0] & object) =>
      postgresDriver({ ...offline, ...options }) as PostgresCacheDriver;
    const buses = [
      busOf({}),
      busOf({ schema: "cache" }),
      busOf({ schema: "Cache" }),
      busOf({ schema: "cache", prefix: "app_" }),
      busOf({ schema: "cache", tables: { entries: "x_entries" } }),
      busOf({ schema: "cache", channel: "my_channel" }),
    ];
    try {
      expect(buses[0]!.channel).toBe(driverOf({}).channel);
      expect(buses[1]!.channel).toBe(driverOf({ schema: "cache" }).channel);
      // The negative control: a bus without the schema is not on the driver's channel.
      expect(buses[0]!.channel).not.toBe(driverOf({ schema: "cache" }).channel);
      expect(buses[2]!.channel).toBe(buses[1]!.channel);
      expect(buses[3]!.channel).toBe(
        driverOf({ schema: "cache", prefix: "app_" }).channel,
      );
      expect(buses[4]!.channel).toBe(
        driverOf({ schema: "cache", tables: { entries: "x_entries" } }).channel,
      );
      // A channel given is used as is: the schema changes nothing.
      expect(buses[5]!.channel).toBe("my_channel");
    } finally {
      for (const bus of buses) await bus.close();
    }
  });

  test.each([
    ["a dot", "cache.app"],
    ["a leading digit", "1cache"],
    ["the empty string", ""],
  ])("pgBus refuses a schema with %s", (_what, schema) => {
    expect(() => pgBus({ ...offline, schema })).toThrow(
      new TypeError(
        `pgBus: schema must be an SQL identifier (letters, digits and _, not starting with a digit, at most 63 characters); got ${JSON.stringify(schema)}`,
      ),
    );
  });

  test("pgBus refuses a pg_ schema", () => {
    expect(() => pgBus({ ...offline, schema: "pg_cache" })).toThrow(
      new TypeError(
        `pgBus: schema must not start with pg_, which Postgres keeps for its own schemas; got "pg_cache"`,
      ),
    );
  });
});

const backend = sqlBackends().find(
  (candidate) => candidate.name === "postgres",
)!;
const unreachable =
  backend.url === undefined ? undefined : await reachError(backend);
if (backend.url === undefined) {
  reportNotConfigured("postgres (schema)", backend.variable);
} else if (unreachable !== undefined) {
  reportUnreachable("postgres (schema)", backend.variable, unreachable);
} else {
  const url = backend.url;
  /** Schemas this run made, dropped by exact name at the end. */
  const schemas = new Set<string>();
  /** A schema name of this run's. */
  const schemaName = (suffix: string): string => {
    const name = runPrefix(`sch${suffix}s`);
    schemas.add(name);
    return name;
  };
  /**
   * Every table prefix this run used, its tables dropped by name at the end
   * outside the schemas too: where a test made them unqualified on purpose,
   * and where a planted fault (a negative control) did.
   */
  const loosePrefixes = new Set<string>();
  /** A table prefix of this run's, recorded for the end. */
  const tablePrefix = (suffix: string): string => {
    const value = runPrefix(`sch${suffix}`);
    loosePrefixes.add(value);
    return value;
  };
  /** Drivers to close at the end. */
  const drivers: CacheDriver[] = [];
  /** A driver, closed at the end. */
  const make = (options: Parameters<typeof postgresDriver>[0]): CacheDriver => {
    const driver = postgresDriver(options);
    drivers.push(driver);
    return driver;
  };
  /** Runs `fn` on a raw client of its own. */
  const raw = async <T>(fn: (sql: SQL) => Promise<T>): Promise<T> => {
    const sql = rawClient(backend);
    try {
      return await fn(sql);
    } finally {
      await sql.close();
    }
  };
  /** `schema.table` of every table whose name starts with `prefix`, from the catalog. */
  const placed = async (prefix: string): Promise<string[]> =>
    await raw(async (sql) =>
      (
        await sql.unsafe<{ t: string }[]>(
          "SELECT table_schema || '.' || table_name AS t FROM information_schema.tables WHERE starts_with(table_name, $1) ORDER BY 1",
          [prefix],
        )
      ).map((row) => row.t),
    );

  afterAll(async () => {
    for (const driver of drivers) {
      await driver.close().catch(() => undefined);
    }
    await raw(async (sql) => {
      for (const schema of schemas) {
        await sql.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      }
    });
    for (const prefix of loosePrefixes) {
      await dropTables(backend, prefix);
    }
  }, 60_000);

  // The kit, with the tables in a schema the driver creates.
  const kitSchema = schemaName("kit_");
  const kitOptions = {
    url,
    prefix: tablePrefix("kit_"),
    schema: kitSchema,
  };
  const kitDriver = postgresDriver(kitOptions);
  await kitDriver.connect!();
  await runCacheDriverConformance(
    "postgres (schema)",
    () => ({
      driver: kitDriver,
      cleanup: async () => await kitDriver.close(),
      rawDump: async () =>
        await sqlRawDump(backend, `"${kitSchema}".${kitOptions.prefix}`),
    }),
    {
      crossProcess: {
        module: backend.module,
        export: backend.exportName,
        options: kitOptions,
      },
      busGap: async () => {
        await raw(async (sql) => {
          await sql.unsafe(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND query ILIKE 'LISTEN%' AND datname = current_database() AND query LIKE $1",
            [`%${(kitDriver as PostgresCacheDriver).channel}%`],
          );
        });
      },
    },
  );

  describe("postgres: tables in a schema", () => {
    test("creates the missing schema and the tables in it, and nowhere else", async () => {
      const schema = schemaName("place_");
      const prefix = tablePrefix("place_");
      const driver = make({ url, prefix, schema });
      await driver.connect!();
      expect(await placed(prefix)).toEqual(
        ["entries", "locks", "stamps", "tags"].map(
          (table) => `${schema}.${prefix}${table}`,
        ),
      );
      const indexes = await raw(
        async (sql) =>
          await sql.unsafe<{ s: string; i: string }[]>(
            "SELECT schemaname AS s, indexname AS i FROM pg_indexes WHERE starts_with(tablename, $1) AND indexname LIKE 'ix\\_%' ORDER BY 2",
            [prefix],
          ),
      );
      expect(indexes).toEqual([
        { s: schema, i: `ix_${prefix}entries_exp` },
        { s: schema, i: `ix_${prefix}tags_key` },
      ]);
      // A second driver on the schema, now existing, connects as well.
      const again = make({ url, prefix, schema });
      await again.connect!();
      await driver.set("ns", entry("k", [1, 2]));
      expect((await again.get("ns", "k"))?.value).toEqual(
        new Uint8Array([1, 2]),
      );
    });

    test("folds the schema as Postgres folds an unquoted name", async () => {
      const schema = schemaName("fold_");
      const prefix = tablePrefix("fold_");
      const driver = make({ url, prefix, schema: schema.toUpperCase() });
      await driver.connect!();
      expect(await placed(prefix)).toContain(`${schema}.${prefix}entries`);
    });

    test("UNLOGGED tables in the schema", async () => {
      const schema = schemaName("unlogged_");
      const prefix = tablePrefix("unlogged_");
      const driver = make({ url, prefix, schema, unlogged: true });
      await driver.connect!();
      const rows = await raw(
        async (sql) =>
          await sql.unsafe<{ p: string }[]>(
            "SELECT c.relpersistence AS p FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind = 'r'",
            [schema],
          ),
      );
      expect(rows.map((row) => row.p)).toEqual(["u", "u", "u", "u"]);
    });

    test("two schemas with the same table names are two stores: data, channel and messages apart", async () => {
      const prefix = tablePrefix("twin_");
      const schemaA = schemaName("twina_");
      const schemaB = schemaName("twinb_");
      const a = make({ url, prefix, schema: schemaA });
      const a2 = make({ url, prefix, schema: schemaA });
      const b = make({ url, prefix, schema: schemaB });
      expect((a as PostgresCacheDriver).channel).toBe(
        (a2 as PostgresCacheDriver).channel,
      );
      expect((a as PostgresCacheDriver).channel).not.toBe(
        (b as PostgresCacheDriver).channel,
      );

      await a.set("ns", entry("k", [1], ["t"]));
      await b.set("ns", entry("k", [2], ["t"]));
      expect((await a.get("ns", "k"))?.value).toEqual(new Uint8Array([1]));
      expect((await b.get("ns", "k"))?.value).toEqual(new Uint8Array([2]));
      expect(await a.increment!("ns", "n", 5, null)).toBe(5);
      expect(await b.increment!("ns", "n", 1, null)).toBe(1);
      expect(await a.deleteByTags!("ns", ["t"], Date.now() + 60_000)).toBe(1);
      expect(await a.get("ns", "k")).toBeUndefined();
      expect((await b.get("ns", "k"))?.value).toEqual(new Uint8Array([2]));
      expect(await a.acquireLock!("ns", "l", "a", 60_000)).toBe(true);
      expect(await b.acquireLock!("ns", "l", "b", 60_000)).toBe(true);

      const received: string[] = [];
      const unsubscribe = await a.subscribe!(
        (message) => {
          received.push(message.namespace);
        },
        () => {},
      );
      await b.publish!({ type: "clear", namespace: "other-schema", at: 0 });
      await Bun.sleep(300);
      expect(received).toEqual([]);
      // The negative control: a second driver on the same schema is heard.
      await a2.publish!({ type: "clear", namespace: "same-schema", at: 1 });
      await waitFor("the same schema's message", () => received.length > 0);
      expect(received).toEqual(["same-schema"]);
      await unsubscribe();
    });

    test("a pgBus given the driver's schema hears it; one without the schema does not", async () => {
      const prefix = tablePrefix("bus_");
      const schema = schemaName("bus_");
      const driver = make({ url, prefix, schema });
      const same = pgBus({ url, prefix, schema });
      const plain = pgBus({ url, prefix });
      const heard: string[] = [];
      const unheard: string[] = [];
      const record =
        (into: string[]) =>
        (message: BusMessage): void => {
          into.push(message.namespace);
        };
      const stopSame = await same.subscribe(record(heard), () => {});
      const stopPlain = await plain.subscribe(record(unheard), () => {});
      try {
        await driver.publish!({
          type: "clear",
          namespace: "from-driver",
          at: 0,
        });
        await waitFor("the driver's message on the schema's bus", () =>
          heard.includes("from-driver"),
        );
        // The other way too: the bus publishes, the driver hears it.
        const toDriver: string[] = [];
        const stopDriver = await driver.subscribe!(record(toDriver), () => {});
        await same.publish({ type: "clear", namespace: "from-bus", at: 1 });
        await waitFor("the bus's message at the driver", () =>
          toDriver.includes("from-bus"),
        );
        await stopDriver();
        await Bun.sleep(300);
        expect(unheard).toEqual([]);
      } finally {
        await stopSame();
        await stopPlain();
        await same.close();
        await plain.close();
      }
    });

    test("an app's own client whose search_path does not name the schema", async () => {
      const schema = schemaName("app_");
      const other = schemaName("appother_");
      const prefix = tablePrefix("app_");
      await raw(async (sql) => {
        await sql.unsafe(`CREATE SCHEMA "${other}"`);
      });
      // Every connection of this client starts in `other`: an unqualified
      // statement would create or read the tables there.
      const sql = new SQL({
        url,
        max: 2,
        connection: { search_path: other },
      });
      try {
        const driver = make({ sql, prefix, schema });
        const cache = createCache({ driver });
        await cache.set("k", "v", { tags: ["t"] });
        expect(await cache.get("k")).toBe("v");
        expect(await cache.increment("hits")).toBe(1);
        await cache.invalidateTags(["t"]);
        expect(await cache.get("k")).toBeUndefined();
        expect(await driver.syncSchema!({ dryRun: true })).toEqual([]);

        const ok: RouterHandler = (_req, res) => {
          res.send("ok");
        };
        const app = new BunRouter({
          throttle: {
            limit: 2,
            window: "1m",
            store: cacheThrottleStore(cache),
            key: () => "client",
          },
        });
        app.get("/", ok);
        const statuses: number[] = [];
        for (let i = 0; i < 3; i++) {
          statuses.push((await app.fetch("/")).status);
        }
        expect(statuses).toEqual([200, 200, 429]);
        await cache.close();

        expect(await placed(prefix)).toEqual(
          ["entries", "locks", "stamps", "tags"].map(
            (table) => `${schema}.${prefix}${table}`,
          ),
        );
      } finally {
        await sql.close();
      }
    });

    test("schema sync: a fresh schema reports nothing; a drift built in it is found there alone", async () => {
      const prefix = tablePrefix("sync_");
      const schema = schemaName("sync_");
      const inSchema = make({ url, prefix, schema });
      // The same names without a schema, in the connection's search_path.
      const loose = make({ url, prefix });
      await inSchema.connect!();
      await loose.connect!();
      expect(await inSchema.syncSchema!({ dryRun: true })).toEqual([]);
      expect(await loose.syncSchema!({ dryRun: true })).toEqual([]);

      await raw(async (sql) => {
        await sql.unsafe(`DROP INDEX "${schema}".ix_${prefix}tags_key`);
      });
      expect(await inSchema.syncSchema!({ dryRun: true })).toEqual([
        {
          description: `create-index ${prefix}tags.ix_${prefix}tags_key: the driver defines it and the table does not have it`,
          applied: false,
          blocking: false,
        },
      ]);
      // The copy outside the schema still has its index: nothing to do there.
      expect(await loose.syncSchema!({ dryRun: true })).toEqual([]);
      const applied = await inSchema.syncSchema!();
      expect(applied.map((change) => change.applied)).toEqual([true]);
      expect(await inSchema.syncSchema!({ dryRun: true })).toEqual([]);

      // syncSchema on connect, in the schema.
      await raw(async (sql) => {
        await sql.unsafe(`DROP INDEX "${schema}".ix_${prefix}entries_exp`);
      });
      const onConnect = make({ url, prefix, schema, syncSchema: true });
      await onConnect.connect!();
      expect(await onConnect.syncSchema!({ dryRun: true })).toEqual([]);
    });
  });
}
