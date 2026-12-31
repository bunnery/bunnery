/** The `sql` module: a SQL database on @bunnery/sql, its tables kept in step. */
import type { Installer } from "../installer";

/** The setting that says which database the app uses. */
export const DATABASE_URL = "DATABASE_URL";

/** Where the database is when {@link DATABASE_URL} is unset. */
export const DEFAULT_DATABASE = "./data/app.sqlite";

/** The settings' and the tests' lines, the same with or without auth. */
const settings = {
  env: [`${DATABASE_URL}: z.string().min(1).default("${DEFAULT_DATABASE}"),`],
  "test-env": [
    "// Each app a test makes gets an empty database of its own.",
    `Bun.env.${DATABASE_URL} = ":memory:";`,
  ],
} as const;

/** @bunnery/sql: the database, its `notes` table created and synced at start, and two routes over it. */
export const sqlModule: Installer = (selection) => {
  const nest = selection.base === "nest";
  const auth = selection.modules.includes("auth");
  return {
    templates: [nest ? "modules-nest/sql" : "modules/sql"],
    dependencies: ["@bunnery/sql"],
    snippets: nest
      ? {
          imports: ['import { DatabaseModule } from "./db/db.module";'],
          install: ["DatabaseModule,"],
          ...settings,
        }
      : auth
        ? {
            // The auth module stores its users in the same database, and is
            // made before security, which limits its sign-ins: so the
            // database opens first.
            imports: ['import { installDatabase, openDatabase } from "./db";'],
            open: ["const db = await openDatabase();"],
            install: ["await installDatabase(app, db);"],
            ...settings,
          }
        : {
            imports: ['import { installDatabase } from "./db";'],
            install: ["await installDatabase(app);"],
            ...settings,
          },
    env: {
      title: "Database",
      keys: [
        {
          name: DATABASE_URL,
          description:
            "The database the app keeps its tables in (src/db.ts), created or brought in step on every start.\nA path is a SQLite file, whose folder is made when missing; a URL names a Postgres, MySQL or MariaDB server.",
          requirement: { kind: "optional", default: DEFAULT_DATABASE },
          values:
            "a SQLite file's path (or sqlite://<path>, or :memory:), or a postgres://, mysql:// or mariadb:// URL",
          example: "postgres://127.0.0.1:5432/app",
        },
      ],
    },
    packages: [
      "**@bunnery/sql**: the database's tables, created and kept in step at every start, on SQLite, Postgres, MySQL or MariaDB (https://bunnery.kingsleyweb.net/sql/).",
    ],
    layout: [
      nest
        ? "`src/db/`: `DatabaseModule` (global): `DatabaseService`, the database opened while the app starts and closed in `onApplicationShutdown`, its tables (`schema()` in `db.service.ts`), and `GET /notes` and `POST /notes`."
        : "`src/db.ts`: the database, its tables (`schema()`), and `GET /notes` and `POST /notes`.",
    ],
    rules: [
      `**A table changes in \`schema()\`** in \`${nest ? "src/db/db.service.ts" : "src/db.ts"}\`, never by hand: the next start adds its new columns and indexes. Changing a column's type rewrites the table under a lock, so the sync leaves it for you to apply deliberately (\`alterColumns: true\`).`,
      "**Every value is bound**: write a query as a tagged template (`` sql`…` ``), whose slots bind the values they hold; never build SQL text from input.",
    ],
  };
};
