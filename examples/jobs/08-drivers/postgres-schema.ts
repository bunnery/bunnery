/**
 * The SQL driver's `schema` option on Postgres: the tables in a schema of
 * their own beside the application's, two schemas holding the same queues
 * without waking each other's workers, the same through `DriverConfig`,
 * and the refusals.
 *
 * ```bash
 * EXAMPLE_POSTGRES_URL=postgres://… bun 08-drivers/postgres-schema.ts
 * ```
 *
 * - `{ schema: "jobs", tablePrefix: "app_" }` gives `jobs.app_jobs`,
 *   `jobs.app_locks`, …; the schema is created on connect when it is
 *   missing, and every statement names it, so no `search_path` is needed.
 * - The `LISTEN`/`NOTIFY` channels include the schema: the same queue in
 *   two schemas never wakes the other's workers.
 * - A name that is not an SQL identifier, starts with `pg_` or is longer
 *   than 63 characters, a `schema` on SQLite (or MySQL, MariaDB), and a `.`
 *   in `tablePrefix` are each a `ConfigError`.
 *
 * Needs `EXAMPLE_POSTGRES_URL`; without it the example says so and skips.
 * It removes the two schemas it made, and only those.
 */
import process from "node:process";
import { SQL } from "bun";
import {
  BunQueue,
  BunQueueWorker,
  createDriver,
  SqlDriver,
} from "@bunnery/jobs";
import { URL_VARIABLES } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

const CONFIG = { name: "ConfigError" } as const;

title("The SQL driver's schema option (Postgres)");

/* ------------------------------------------------------------------ */
step("Refusals, before any connection");

await checkRejects(
  "schema on SQLite",
  () => new SqlDriver({ url: "sqlite://:memory:", schema: "jobs" }),
  { ...CONFIG, message: /schema/ },
);
for (const [why, schema] of [
  ["a pg_ name", "pg_jobs"],
  ["not an identifier", "jobs-and-more"],
  ["longer than 63 characters", "j".repeat(64)],
] as const) {
  await checkRejects(
    why,
    () => new SqlDriver({ url: "postgres://localhost/app", schema }),
    { ...CONFIG, message: /schema/ },
  );
}
await checkRejects(
  'a "." in tablePrefix, the old way to a schema',
  () =>
    new SqlDriver({
      url: "postgres://localhost/app",
      tablePrefix: "jobs.app_",
    }),
  { ...CONFIG, message: /schema/ },
);

const url = process.env[URL_VARIABLES.postgres];
if (url === undefined) {
  console.log(`\nskipped the Postgres part: set ${URL_VARIABLES.postgres}`);
  summary();
  process.exit(process.exitCode ?? 0);
}

const run = Date.now().toString(36);
const SCHEMAS = [`examples_a_${run}`, `examples_b_${run}`] as const;
const admin = new SQL(url);

try {
  /* ---------------------------------------------------------------- */
  step(`{ schema: "${SCHEMAS[0]}", tablePrefix: "app_" }`);

  const a = new SqlDriver({ url, schema: SCHEMAS[0], tablePrefix: "app_" });
  await a.connect();
  const rows: { table_name: string }[] =
    await admin`SELECT table_name FROM information_schema.tables WHERE table_schema = ${SCHEMAS[0]} ORDER BY table_name`;
  const tables = rows.map((row) => row.table_name);
  show("tables in the schema", tables);
  check(
    "the schema was created, with app_jobs in it",
    tables.includes("app_jobs"),
    tables,
  );
  check("and app_locks", tables.includes("app_locks"), tables);
  const outside: { n: number }[] =
    await admin`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'app_jobs'`;
  checkEqual("nothing in public", outside[0]?.n, 0);
  checkEqual(
    "the schema sync finds nothing to do",
    (await a.syncSchema({ dryRun: true })).length,
    0,
  );

  /* ---------------------------------------------------------------- */
  step("The same queue in a second schema, through DriverConfig");

  const b = createDriver({
    type: "sql",
    url,
    schema: SCHEMAS[1],
    tablePrefix: "app_",
  });
  await b.connect();
  const namespace = `schema-example-${run}`;
  const ran = { a: [] as string[], b: [] as string[] };
  const worker = (driver: typeof a | typeof b, side: "a" | "b") =>
    new BunQueueWorker<{ id: string }, void>(
      "emails",
      async (job) => {
        ran[side].push(job.data.id);
      },
      // A long poll: a job is found at once only when its schema's NOTIFY wakes the worker.
      { namespace, driver, pollInterval: 60_000 },
    );
  const workers = [worker(a, "a"), worker(b, "b")];
  for (const each of workers) void each.run();
  await Bun.sleep(300);

  const queueB = new BunQueue<{ id: string }, void>("emails", {
    namespace,
    driver: b,
  });
  const started = performance.now();
  await queueB.add("welcome", { id: "for-b" });
  await waitFor("schema b's worker runs it", () => ran.b.length === 1, {
    timeout: 10_000,
  });
  show(
    "woken by its own schema's NOTIFY",
    `${Math.round(performance.now() - started)}ms`,
  );
  await Bun.sleep(300);
  checkEqual("schema a's worker never saw it", ran.a, []);
  checkEqual("schema b's worker ran it once", ran.b, ["for-b"]);
  const inA: { n: number }[] = await admin.unsafe(
    `SELECT count(*)::int AS n FROM "${SCHEMAS[0]}".app_jobs`,
  );
  checkEqual("and not in schema a's", inA[0]?.n, 0);

  await Promise.all(workers.map((each) => each.close()));
  await queueB.close();
  await a.close();
  await b.close();
} finally {
  for (const schema of SCHEMAS)
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.close();
}

summary();
