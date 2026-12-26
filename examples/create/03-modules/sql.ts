/**
 * `--with sql`: an app with a SQL database, made and run as a user runs it.
 *
 * ```bash
 * bun 03-modules/sql.ts
 * EXAMPLE_POSTGRES_URL=postgres://… bun 03-modules/sql.ts   # on Postgres too
 * ```
 *
 * - **What it adds**: `src/db.ts` (the database from `DATABASE_URL`, its
 *   `notes` table as data, created and kept in step at every start, and
 *   `GET /notes` and `POST /notes`), `test/db.test.ts`, the @bunnery/sql
 *   dependency, the `DATABASE_URL` setting (default `./data/app.sqlite`), and
 *   a `test/setup.ts` line giving the tests an in-memory database.
 * - **The app answers**: a note posted is listed, newest first; an empty one
 *   is a `400`.
 * - **`DATABASE_URL`**: unset, the app makes `data/app.sqlite` (its folder
 *   included) and the notes outlive a restart. `:memory:` is the negative
 *   control: a restart starts empty. With `EXAMPLE_POSTGRES_URL` set, the
 *   same app runs on Postgres, its table made in a schema of the run's own
 *   (dropped after);
 *   without it that part is skipped, and says so.
 * - The app is made in a temporary folder with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { SQL } from "bun";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { json, makeApp } from "../shared/app";

title("--with sql: a database, its tables kept in step");

const app = await makeApp({ modules: ["sql"] });
const plain = await makeApp();

/** The texts `GET /notes` lists. */
async function texts(running: { fetch: (path: string) => Promise<Response> }) {
  const { notes } = (await (await running.fetch("/notes")).json()) as {
    notes: { text: string }[];
  };
  return notes.map((note) => note.text);
}

try {
  step("what it adds to the app");
  const manifest = JSON.parse(
    readFileSync(join(app.dir, "package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  check(
    "src/db.ts and its test",
    ["src/db.ts", "test/db.test.ts"].every((path) =>
      existsSync(join(app.dir, path)),
    ),
  );
  check("the @bunnery/sql dependency", "@bunnery/sql" in manifest.dependencies);
  check(
    "DATABASE_URL, documented with its default",
    readFileSync(join(app.dir, ".env.example"), "utf8").includes(
      "# Optional (default: ./data/app.sqlite)\n",
    ),
  );
  check(
    "the tests get an in-memory database",
    readFileSync(join(app.dir, "test/setup.ts"), "utf8").includes(
      'Bun.env.DATABASE_URL = ":memory:";',
    ),
  );
  check(
    "negative control: an app made without it has none of that",
    !existsSync(join(plain.dir, "src/db.ts")) &&
      !readFileSync(join(plain.dir, "test/setup.ts"), "utf8").includes(
        "DATABASE_URL",
      ),
  );

  step("notes stored in the default SQLite file, which outlives a restart");
  const running = await app.start();
  checkEqual(
    "POST /notes: 201",
    (await running.fetch("/notes", json("POST", { text: "Buy milk" }))).status,
    201,
  );
  await Bun.sleep(2);
  await running.fetch("/notes", json("POST", { text: "Call Ada" }));
  checkEqual("listed newest first", await texts(running), [
    "Call Ada",
    "Buy milk",
  ]);
  checkEqual(
    "an empty note: 400",
    (await running.fetch("/notes", json("POST", { text: "  " }))).status,
    400,
  );
  await running.stop();
  check(
    "the file and its folder were made",
    existsSync(join(app.dir, "data/app.sqlite")),
  );
  const restarted = await app.start();
  checkEqual("the restarted app lists them still", await texts(restarted), [
    "Call Ada",
    "Buy milk",
  ]);
  await restarted.stop();

  step("negative control: DATABASE_URL=:memory: starts empty every time");
  const memory = await app.start({ DATABASE_URL: ":memory:" });
  await memory.fetch("/notes", json("POST", { text: "Gone soon" }));
  checkEqual("stored", await texts(memory), ["Gone soon"]);
  await memory.stop();
  const empty = await app.start({ DATABASE_URL: ":memory:" });
  checkEqual("gone after a restart", await texts(empty), []);
  await empty.stop();

  step("DATABASE_URL set to Postgres: the same app, its table made there");
  const postgres = process.env.EXAMPLE_POSTGRES_URL;
  if (!postgres) {
    show(
      "skipped: set EXAMPLE_POSTGRES_URL (a Postgres database for examples) to run it",
    );
  } else {
    // A schema of this run's own, named in the URL's search_path, so no
    // other table called notes is touched; it is dropped at the end.
    const schemaName = `create_example_${crypto.randomUUID().slice(0, 8)}`;
    const sql = new SQL(postgres);
    try {
      await sql.unsafe(`CREATE SCHEMA ${schemaName}`);
      const url = `${postgres}${postgres.includes("?") ? "&" : "?"}search_path=${schemaName}`;
      const pg = await app.start({ DATABASE_URL: url });
      await pg.fetch("/notes", json("POST", { text: "On Postgres" }));
      checkEqual("stored and listed", await texts(pg), ["On Postgres"]);
      await pg.stop();
      const [table] = (await sql.unsafe(
        `SELECT to_regclass('${schemaName}.notes')::text AS name`,
      )) as { name: string | null }[];
      checkEqual(
        "the notes table was made there",
        table?.name,
        `${schemaName}.notes`,
      );
    } finally {
      await sql.unsafe(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
      await sql.close();
    }
  }
} finally {
  app.remove();
  plain.remove();
}

summary();
