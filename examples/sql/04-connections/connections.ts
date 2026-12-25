/**
 * Connections: a URL or fields, the client options Bun needs for each
 * engine, and retrying what only failed because of its timing.
 *
 * ```bash
 * bun 04-connections/connections.ts
 * ```
 *
 * - A connection is a URL or fields (`{ connection: { host, port, user,
 *   password, database, tls, params } }`); a URL wins when both are given,
 *   so an environment variable overrides a config file. Neither is a
 *   `ConfigError`.
 * - `sqlClientOptions()` names the adapter for SQLite, since Bun reads a URL
 *   with no scheme as Postgres, and passes the path again as `filename`,
 *   which Bun 1.4.2 reads where it ignores `url`. For MySQL and MariaDB it
 *   takes `allowPublicKeyRetrieval` out of the URL and passes it as the
 *   option Bun honours.
 * - `withLockRetry(work)` retries what every engine reports as "the timing
 *   was wrong" (`isTransientLockError`: a deadlock, a lock wait timeout, a
 *   serialization failure, `SQLITE_BUSY`), and rethrows anything else at
 *   once.
 * - No server is needed: the SQLite parts open a file, and the server
 *   options are only computed.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  databaseFromUrl,
  isTransientLockError,
  openSqlClient,
  resolveConnectionUrl,
  sqlClientOptions,
  toConnectionUrl,
  withLockRetry,
} from "@bunnery/sql/connection";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("connections");

/* ------------------------------------------------------------------ */
step("a URL or fields");
const defaults = { scheme: "postgres", host: "127.0.0.1", port: 5432 };
const fromFields = toConnectionUrl(
  {
    host: "db.internal",
    user: "app",
    password: "change-me",
    database: "orders",
    params: { application_name: "orders-api" },
  },
  defaults,
);
show("from fields", fromFields.replace("change-me", "…"));
checkEqual(
  "the fields become a URL",
  fromFields,
  "postgres://app:change-me@db.internal:5432/orders?application_name=orders-api",
);
checkEqual("databaseFromUrl", databaseFromUrl(fromFields), "orders");
checkEqual(
  "a URL wins over fields",
  resolveConnectionUrl(
    {
      url: "postgres://app@db.override/orders",
      connection: { host: "db.internal" },
    },
    defaults,
    "The orders store",
  ),
  "postgres://app@db.override/orders",
);
await checkRejects(
  "neither: a ConfigError naming what it is for",
  () => resolveConnectionUrl({}, defaults, "The orders store"),
  { name: "ConfigError", message: /orders store/ },
);

/* ------------------------------------------------------------------ */
step("sqlClientOptions(): what Bun needs for each engine");
checkEqual(
  "SQLite: the adapter named, the path as filename too",
  sqlClientOptions("sqlite", { url: "./data/app.sqlite" }, "The app"),
  {
    adapter: "sqlite",
    url: "./data/app.sqlite",
    filename: "./data/app.sqlite",
  },
);
checkEqual(
  "MySQL: allowPublicKeyRetrieval taken out of the URL, passed as the option",
  sqlClientOptions(
    "mysql",
    { url: "mysql://app@db.internal:3307/orders?allowPublicKeyRetrieval=true" },
    "The app",
  ),
  {
    url: "mysql://app@db.internal:3307/orders",
    allowPublicKeyRetrieval: true,
  },
);
checkEqual(
  "Postgres: the URL as it is",
  sqlClientOptions(
    "postgres",
    { url: "postgres://app@db.internal/orders" },
    "The app",
  ),
  { url: "postgres://app@db.internal/orders" },
);

/* ------------------------------------------------------------------ */
step("openSqlClient() on a SQLite file");
const dir = mkdtempSync(join(tmpdir(), "bunnery-sql-connections-"));
try {
  const path = join(dir, "app.sqlite");
  const first = openSqlClient("sqlite", { url: path }, "The app");
  await first.unsafe("CREATE TABLE notes (id TEXT PRIMARY KEY)");
  await first.unsafe("INSERT INTO notes (id) VALUES ('n1')");
  await first.close();
  const second = openSqlClient("sqlite", { url: `file:${path}` }, "The app");
  checkEqual(
    "a second client, by a file: URL, opens the same file",
    (await second.unsafe<{ id: string }[]>("SELECT id FROM notes")).map(
      (row) => row.id,
    ),
    ["n1"],
  );
  await second.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}

/* ------------------------------------------------------------------ */
step("withLockRetry(): the timing, retried; anything else, not");
/** An error shaped as Postgres reports a deadlock. */
const deadlock = Object.assign(new Error("deadlock detected"), {
  code: "40P01",
});
/** As SQLite reports a busy database. */
const busy = Object.assign(new Error("database is locked"), {
  code: "SQLITE_BUSY",
});
const notUnique = Object.assign(new Error("duplicate key"), { code: "23505" });
checkEqual(
  "isTransientLockError",
  [deadlock, busy, notUnique].map((error) => isTransientLockError(error)),
  [true, true, false],
);
let attempts = 0;
const value = await withLockRetry(() => {
  attempts++;
  if (attempts < 3) return Promise.reject(attempts === 1 ? deadlock : busy);
  return Promise.resolve("committed");
});
checkEqual(
  "a deadlock, then a busy database, then done",
  [value, attempts],
  ["committed", 3],
);
let tries = 0;
await checkRejects(
  "a unique violation is rethrown at once",
  () =>
    withLockRetry(() => {
      tries++;
      return Promise.reject(notUnique);
    }),
  { message: /duplicate key/ },
);
checkEqual("after one attempt", tries, 1);

summary();
