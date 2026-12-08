/**
 * `@bunnery/auth/sql`: better-auth's database adapter on @bunnery/sql,
 * for Postgres, MySQL, MariaDB and SQLite through Bun's own `SQL` client.
 *
 * ```ts
 * import { betterAuth } from "better-auth";
 * import { bunSqlAdapter } from "@bunnery/auth/sql";
 *
 * export const auth = betterAuth({
 *   database: bunSqlAdapter({ url: process.env.DATABASE_URL, syncSchema: true }),
 * });
 * ```
 *
 * Bun only. Needs `better-auth` (`better-auth/adapters`, `better-auth/db`)
 * and `@bunnery/sql`.
 */
export { bunSqlAdapter } from "./adapter";
export type { BunSqlAdapter, BunSqlAdapterOptions } from "./adapter";
export type { AuthSchemaChange } from "./sync";
