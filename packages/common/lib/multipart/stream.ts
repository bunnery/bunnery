import type { pipeline } from "node:stream";
import { loadStream, loadUtil } from "../utils/lazyDeps";

/** `node:stream`'s `pipeline`, promisified, once loaded. */
let pumpFunction: typeof pipeline.__promisify__ | undefined;

/**
 * `node:stream`'s `pipeline`, promisified. Loads `node:stream` on its first
 * call.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- pump's stand-in: pipeline.__promisify__, loaded on the first call, called with the arguments given
export const pump = ((...args: Parameters<typeof pipeline>) =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- pump's stand-in: pipeline.__promisify__, loaded on the first call, called with the arguments given
  Reflect.apply(
    (pumpFunction ??= loadUtil().promisify(loadStream().pipeline)),
    undefined,
    args,
  ) as Promise<void>) as typeof pipeline.__promisify__;
