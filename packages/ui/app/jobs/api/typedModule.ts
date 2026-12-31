/** The typed client's module (`./typed`). */
export type TypedModule = typeof import("./typed");

/** The module once it has loaded, so later calls wait for nothing. */
let loading: Promise<TypedModule> | undefined;

/**
 * The typed client's module, loaded on the first call that needs it. It
 * carries `@bunnery/client` and the route map, which the entry module
 * leaves to a chunk of their own (the bundle budget's reason): the first
 * call made, `GET /meta` at boot, loads it beside the first screen's chunk.
 */
export function typedModule(): Promise<TypedModule> {
  loading ??= import("./typed");
  return loading;
}
