/**
 * The engines an example runs on: SQLite always, in a file of its own, and
 * Postgres, MySQL and MariaDB when their URL variable is set.
 *
 * - An engine whose variable is unset is skipped, and named, so a run says
 *   what it did not cover.
 * - An engine whose variable is set but cannot be reached fails the example,
 *   naming the engine: a set variable is a claim of coverage.
 * - Every table an example makes is named with `prefix()`, which holds this
 *   process's id, and dropped by that exact name with `dropTables()`.
 */
import type { SQL } from "bun";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { dialectFor } from "@bunnery/sql/dialect";
import type { SqlAdapter, SqlDialect } from "@bunnery/sql/dialect";
import type { SyncBackend } from "@bunnery/sql/sync";

/** The server engines, and the variable naming each one's URL. */
export const SERVERS = [
  { adapter: "postgres", variable: "EXAMPLE_POSTGRES_URL" },
  { adapter: "mysql", variable: "EXAMPLE_MYSQL_URL" },
  { adapter: "mariadb", variable: "EXAMPLE_MARIADB_URL" },
] as const satisfies readonly { adapter: SqlAdapter; variable: string }[];

/** One engine, opened. */
export interface Engine {
  /** The engine's name. */
  readonly adapter: SqlAdapter;
  /** Its dialect. */
  readonly dialect: SqlDialect;
  /** A client from `openSqlClient`. */
  readonly sql: SQL;
  /** The client as `syncSqlSchema` reads and writes through it. */
  readonly backend: SyncBackend;
  /** Closes the client (and removes SQLite's folder). */
  readonly close: () => Promise<void>;
}

/** The backend `syncSqlSchema` takes, over a client. */
export function backendOf(sql: SQL): SyncBackend {
  return {
    all: async <TRow>(text: string, params: string[]) =>
      await sql.unsafe<TRow[]>(text, params),
    run: async (text: string) => {
      await sql.unsafe(text);
    },
  };
}

/** A table-name prefix naming this process and `engine`. */
export function prefix(engine: SqlAdapter): string {
  return `bun_sql_example_${process.pid}_${engine}_`;
}

/** Drops each of `tables`, by its exact name, if it exists. */
export async function dropTables(
  engine: Engine,
  tables: readonly string[],
): Promise<void> {
  for (const table of tables)
    await engine.sql.unsafe(`DROP TABLE IF EXISTS ${table}`);
}

/** Opens `adapter` at `url`; refuses with the engine's name if it does not answer. */
async function open(adapter: SqlAdapter, url: string): Promise<Engine> {
  const sql = openSqlClient(adapter, { url }, `The ${adapter} example`, {
    max: 4,
    connectionTimeout: 10,
  });
  try {
    await sql.unsafe("SELECT 1");
  } catch (error) {
    await sql.close().catch(() => undefined);
    throw new Error(
      `${adapter}: its URL is set but it cannot be reached (${(error as Error).message})`,
      { cause: error },
    );
  }
  return {
    adapter,
    dialect: dialectFor(adapter),
    sql,
    backend: backendOf(sql),
    close: () => sql.close(),
  };
}

/** SQLite in a file of its own, removed on close. */
export async function sqlite(): Promise<Engine> {
  const dir = mkdtempSync(join(tmpdir(), "bunnery-sql-example-"));
  const engine = await open("sqlite", join(dir, "example.sqlite"));
  return {
    ...engine,
    close: async () => {
      await engine.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * SQLite, then each server whose variable is set. Prints the servers it
 * skipped.
 */
export async function engines(): Promise<Engine[]> {
  const opened = [await sqlite()];
  const skipped: string[] = [];
  for (const server of SERVERS) {
    const url = process.env[server.variable];
    if (url === undefined || url === "") skipped.push(server.variable);
    else opened.push(await open(server.adapter, url));
  }
  if (skipped.length > 0)
    console.log(`(not run on the servers: ${skipped.join(", ")} unset)`);
  return opened;
}

/** One server engine, or `undefined` (and a printed line) when its variable is unset. */
export async function server(
  adapter: (typeof SERVERS)[number]["adapter"],
): Promise<Engine | undefined> {
  const { variable } = SERVERS.find((entry) => entry.adapter === adapter)!;
  const url = process.env[variable];
  if (url === undefined || url === "") {
    console.log(`(${adapter} not run: ${variable} is unset)`);
    return undefined;
  }
  return open(adapter, url);
}
