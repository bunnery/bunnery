/**
 * The package's error types that several modules share.
 *
 * bun-common's errors mostly live beside what throws them
 * (`PayloadTooLargeError` in `BunRequest.ts`, `ContractError` in
 * `contract/`, `PathSyntaxError` in `utils/expressPath.ts`); this module is
 * for the ones with no single home — today only `ConfigError`, thrown by
 * the docs generator (`lib/docs/`) and anything else checking a caller's
 * configuration.
 *
 * `ConfigError` moved to `@kingsleyweb/bun-contract` (kingsloob1/bun-node#966),
 * so a browser entry can throw it without bun-common; this is the same class,
 * re-exported, not a copy.
 */
export { ConfigError } from "@kingsleyweb/bun-contract/lib/errors";
