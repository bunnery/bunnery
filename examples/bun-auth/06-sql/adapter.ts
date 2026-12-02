/**
 * better-auth's database on bun-sql: `bunSqlAdapter` on SQLite always, and on
 * Postgres, MySQL and MariaDB when their URLs are set.
 *
 * ```bash
 * bun 06-sql/adapter.ts
 * EXAMPLE_POSTGRES_URL=postgres://user:pass@localhost:5432/app \
 *   EXAMPLE_MYSQL_URL=mysql://user:pass@localhost:3307/app?allowPublicKeyRetrieval=true \
 *   EXAMPLE_MARIADB_URL=mariadb://user:pass@localhost:3306/app bun 06-sql/adapter.ts
 * ```
 *
 * - SQLite runs on a file of its own, so the example always has one engine.
 *   It names each server engine it skipped; a URL that is set but
 *   unreachable fails, naming the engine.
 * - Each engine's tables sit under a prefix naming this process
 *   (`bun_auth_example_<pid>_`), and the example drops exactly those tables
 *   at the end, even when a check failed.
 * - Per engine: a dry run plans every table, `syncSchema` creates them, a
 *   second dry run finds nothing left to do, and a user signs up and in
 *   through better-auth on the database.
 */
import type { SqlAdapter } from "@kingsleyweb/bun-sql/dialect";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { openSqlClient } from "@kingsleyweb/bun-sql/connection";
import { betterAuth } from "better-auth";
import {
  cookieOf,
  jsonPost,
  ORIGIN,
  PASSWORD,
  sharedOptions,
} from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("bunSqlAdapter: better-auth's tables on bun-sql");

/** The table prefix this run uses, so it touches nothing else. */
const PREFIX = `bun_auth_example_${process.pid}_`;

/** The SQLite file this run uses, removed at the end. */
const FILE = join(tmpdir(), `${PREFIX}auth.sqlite`);

/** Each engine to run on, and its URL; a server engine without one is skipped. */
const engines: { name: SqlAdapter; url: string }[] = [
  { name: "sqlite", url: FILE },
];
for (const [name, variable] of [
  ["postgres", "EXAMPLE_POSTGRES_URL"],
  ["mysql", "EXAMPLE_MYSQL_URL"],
  ["mariadb", "EXAMPLE_MARIADB_URL"],
] as const) {
  const url = process.env[variable];
  if (url) {
    engines.push({ name, url });
  } else {
    show(`${name} skipped`, `${variable} is not set`);
  }
}

for (const engine of engines) {
  step(engine.name);
  const database = bunSqlAdapter({
    url: engine.url,
    adapter: engine.name,
    prefix: PREFIX,
  });
  const auth = betterAuth(sharedOptions(database));
  const created: string[] = [];
  try {
    const plan = await database.syncSchema(auth.options, { dryRun: true });
    const tables = plan.filter((change) => change.kind === "create-table");
    show(
      "planned tables",
      tables.map((change) => change.table),
    );
    checkEqual(
      `${engine.name}: better-auth's four tables planned`,
      tables.length,
      4,
    );
    check(
      `${engine.name}: a dry run applies nothing`,
      plan.every((change) => !change.applied),
    );

    const applied = await database.syncSchema(auth.options);
    created.push(
      ...applied
        .filter((change) => change.kind === "create-table" && change.applied)
        .map((change) => change.table),
    );
    checkEqual(`${engine.name}: four tables created`, created.length, 4);

    const again = await database.syncSchema(auth.options, { dryRun: true });
    checkEqual(`${engine.name}: nothing left to do`, again, []);

    const up = await auth.handler(
      new Request(
        `${ORIGIN}/api/auth/sign-up/email`,
        jsonPost({
          email: "ann@example.test",
          password: PASSWORD,
          name: "Ann",
        }),
      ),
    );
    checkEqual(`${engine.name}: signed up`, up.status, 200);

    const wrong = await auth.handler(
      new Request(
        `${ORIGIN}/api/auth/sign-in/email`,
        jsonPost({ email: "ann@example.test", password: "not the password" }),
      ),
    );
    checkEqual(
      `${engine.name}: a wrong password is refused`,
      wrong.status,
      401,
    );

    const signIn = await auth.handler(
      new Request(
        `${ORIGIN}/api/auth/sign-in/email`,
        jsonPost({ email: "ann@example.test", password: PASSWORD }),
      ),
    );
    const found = await auth.api.getSession({
      headers: new Headers({ cookie: cookieOf(signIn) }),
    });
    show("session read back", found?.user.email);
    checkEqual(
      `${engine.name}: signed in`,
      found?.user.email,
      "ann@example.test",
    );
  } finally {
    await database.close();
    if (engine.name === "sqlite") {
      for (const suffix of ["", "-wal", "-shm"]) {
        rmSync(`${FILE}${suffix}`, { force: true });
      }
    } else if (created.length > 0) {
      // Drop exactly the tables this run created.
      const client = openSqlClient(engine.name, { url: engine.url }, "example");
      try {
        for (const table of created) {
          await client.unsafe(`DROP TABLE IF EXISTS ${table}`);
        }
      } finally {
        await client.close();
      }
    }
  }
}

summary();
