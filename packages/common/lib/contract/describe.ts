/**
 * Moved to `@bunnery/contract`; this
 * path re-exports that package's `lib/describe.ts` unchanged, so every import of
 * it keeps working. Its functions log, so loading it installs @bunnery/common's
 * logger resolution first (`./logger`).
 */
import "./logger";

export * from "@bunnery/contract/lib/describe";
