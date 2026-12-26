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
