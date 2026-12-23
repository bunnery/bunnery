import type { pipeline } from "node:stream";
import { loadStream, loadUtil } from "../utils/lazyDeps";

/** `node:stream`'s `pipeline`, promisified, once loaded. */
let pumpFunction: typeof pipeline.__promisify__ | undefined;

/**
 * `node:stream`'s `pipeline`, promisified. Loads `node:stream` on its first
 * call.
 */
export const pump = ((...args: unknown[]) =>
  Reflect.apply(
    (pumpFunction ??= loadUtil().promisify(loadStream().pipeline)),
    undefined,
    args,
  ) as Promise<void>) as typeof pipeline.__promisify__;
