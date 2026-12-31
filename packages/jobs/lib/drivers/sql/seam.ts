/**
 * @bunnery/jobs on @bunnery/sql (PR-D0b): the options @bunnery/jobs hands every @bunnery/sql
 * function that can refuse an argument, so a refusal is still @bunnery/jobs' own
 * `ConfigError` (`code: "CONFIG"`), message for message, as it was before the
 * SQL layer moved (decision 3).
 *
 * One frozen object: @bunnery/sql caches its dialects per error maker, so every
 * @bunnery/jobs driver shares one set (and SQLite's one write lock).
 */
import type { SqlErrorOptions } from "@bunnery/sql";
import { ConfigError, readContext } from "../../shared/errors";

/** @bunnery/jobs' `ConfigError`, as @bunnery/sql's error maker. */
export const JOBS_SQL: SqlErrorOptions = Object.freeze<SqlErrorOptions>({
  configError: (message, details) =>
    new ConfigError(message, readContext(details)),
});
