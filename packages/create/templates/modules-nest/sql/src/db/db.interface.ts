import type { SqlAdapter, SqlDialect } from "@bunnery/sql/dialect";
import type { SQL } from "bun";

/** The app's database: its client, and the engine it runs on. */
export interface Database {
  /** Bun's SQL client: tagged templates (`` sql`SELECT …` ``) bind every value. */
  readonly sql: SQL;
  /** The engine: postgres, mysql, mariadb or sqlite. */
  readonly adapter: SqlAdapter;
  /** The engine's column types and quirks. */
  readonly dialect: SqlDialect;
}
