/**
 * Defaults the bundled drivers share.
 */

/**
 * The operation timeout a networked driver suggests, in ms (#1012): what
 * `createCache` bounds each of its operations with when the cache sets no
 * `timeout` of its own. Redis, Postgres, MySQL, MariaDB, MongoDB, S3 and
 * Azure Blob Storage declare it as `capabilities.defaultTimeout`; the
 * in-process drivers (memory, file, SQLite) declare none.
 */
export const NETWORK_DEFAULT_TIMEOUT = 2_000;
