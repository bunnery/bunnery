/**
 * `bun create bunnery`, as a library: what a new app can be made of. The
 * command itself is `lib/cli.ts`.
 */
export {
  BASE_NAMES,
  BASES,
  CORE,
  CORE_NAMES,
  isBaseName,
  isCoreName,
  isModuleName,
  MODULE_NAMES,
  MODULES,
} from "./modules";
export type {
  BaseInfo,
  BaseName,
  CoreInfo,
  CoreName,
  ModuleInfo,
  ModuleName,
} from "./modules";
export { ScaffoldError } from "./errors";
export type { ScaffoldErrorCode } from "./errors";
export { scaffold } from "./scaffold";
export type { ScaffoldOptions, ScaffoldResult } from "./scaffold";
export type { ScaffoldFile } from "./compose";
export type { ImpliedModule } from "./selection";
