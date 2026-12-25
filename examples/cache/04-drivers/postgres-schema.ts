/**
 * `postgresDriver({ schema })` and `pgBus({ schema })`: a cache's tables in
 * a Postgres schema of their own, two schemas on the same table names
 * sharing nothing, and a separate bus that follows a driver in a schema.
 *
 * ```bash
 * EXAMPLE_POSTGRES_URL=postgres://user:pass@localhost:5432/app bun 04-drivers/postgres-schema.ts
 * ```
 *
 * - The tables go in the schema (`<schema>.bun_cache_entries`, …), created
 *   on connect when missing, whatever the connection's `search_path` says.
 * - The name is folded to lower case as Postgres folds it; `pg_…`, a name
 *   longer than 63 characters or one that is not an identifier throws a
 *   `TypeError`.
 * - Two drivers on the same table names in two schemas share neither data
 *   nor invalidations: the `LISTEN` channel includes the schema.
 * - A `pgBus` beside a driver in a schema takes the same `schema` to share
 *   its channel.
 * - Without `EXAMPLE_POSTGRES_URL` the Postgres part is skipped, visibly.
 *   It creates two schemas named after this process and drops exactly those
 *   at the end.
 */
import { SQL } from "bun";
import process from "node:process";
import { createCache, pgBus, postgresDriver } from "@bunnery/cache";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title, waitFor } from "../shared/console";

title("A Postgres schema for the cache (postgresDriver and pgBus)");

/* ------------------------------------------------------------------ */
step("Names that are refused");

const URL_FOR_CHECKS = "postgres://user:pass@127.0.0.1:1/app";
for (const [why, schema] of [
  ["starting with pg_", "pg_cache"],
  ["not an identifier", "cache-tier"],
  ["longer than 63 characters", "c".repeat(64)],
  ["schema.table", "app.cache"],
] as const) {
  await checkRejects(
    why,
    () => postgresDriver({ url: URL_FOR_CHECKS, schema }),
    { name: "TypeError" },
  );
}

const url = process.env.EXAMPLE_POSTGRES_URL;
if (url === undefined || url === "") {
  console.log("skipped: postgres (set EXAMPLE_POSTGRES_URL)");
  summary();
  process.exit(0);
}

const run = `${process.pid}_${Date.now().toString(36)}`;
const SCHEMA_A = `examples_cache_a_${run}`;
const SCHEMA_B = `examples_cache_b_${run}`;
const admin = new SQL(url);

try {
  /* ---------------------------------------------------------------- */
  step("Tables in the schema, the name folded to lower case");

  const a1 = createCache({
    driver: postgresDriver({ url, schema: SCHEMA_A.toUpperCase() }),
    namespace: "shop",
    l1: true,
  });
  await a1.set("price:42", 19.99);
  const tables: { table_schema: string; table_name: string }[] = await admin`
    SELECT table_schema, table_name FROM information_schema.tables
    WHERE table_schema IN (${SCHEMA_A}, ${SCHEMA_A.toUpperCase()})
    ORDER BY table_name`;
  check(
    `the tables are in ${SCHEMA_A}`,
    tables.length > 0 && tables.every((row) => row.table_schema === SCHEMA_A),
    tables,
  );
  check(
    "bun_cache_entries among them",
    tables.some((row) => row.table_name === "bun_cache_entries"),
    tables.map((row) => row.table_name),
  );

  /* ---------------------------------------------------------------- */
  step("Two schemas, the same table names: nothing shared");

  const b = createCache({
    driver: postgresDriver({ url, schema: SCHEMA_B }),
    namespace: "shop",
    l1: true,
  });
  checkEqual(
    "schema b does not see schema a's entry",
    await b.get("price:42"),
    undefined,
  );
  await b.set("price:42", 5);
  checkEqual(
    "and its own write leaves a's alone",
    await a1.get("price:42", { tier: "l2" }),
    19.99,
  );

  /* ---------------------------------------------------------------- */
  step("A pgBus with the same schema shares the driver's channel");

  const a2 = createCache({
    driver: postgresDriver({ url, schema: SCHEMA_A }),
    namespace: "shop",
    l1: true,
    bus: pgBus({ url, schema: SCHEMA_A }),
  });
  // L1 starts once the bus listens: until then a2 holds no copy. It holds
  // one once an entry deleted behind its back (no message) still reads.
  await a1.set("warm-up", 1);
  await waitFor("a2's bus to listen", async () => {
    if ((await a2.get("warm-up")) !== 1) return false;
    await admin.unsafe(`DELETE FROM "${SCHEMA_A}".bun_cache_entries`);
    if ((await a2.get("warm-up")) === 1) return true;
    await a1.set("warm-up", 1);
    return false;
  });
  await a1.set("stock:7", 3);
  checkEqual(
    "a second process reads a's entry, and keeps it in its L1",
    await a2.get("stock:7"),
    3,
  );
  await a1.set("stock:7", 2);
  // Well inside the L1's own lifetime, so only the bus can explain the new value.
  await waitFor(
    "the invalidation to reach the pgBus cache",
    async () => (await a2.get("stock:7")) === 2,
    {
      timeout: 3_000,
    },
  );
  checkEqual(
    "a's write reached a2's L1 through pgBus",
    await a2.get("stock:7"),
    2,
  );

  await a1.close();
  await a2.close();
  await b.close();
} finally {
  for (const schema of [SCHEMA_A, SCHEMA_B]) {
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  }
  const left: { n: number }[] = await admin`
    SELECT count(*)::int AS n FROM information_schema.schemata
    WHERE schema_name IN (${SCHEMA_A}, ${SCHEMA_B})`;
  checkEqual("both schemas dropped", left[0]?.n, 0);
  await admin.close();
}

summary();
