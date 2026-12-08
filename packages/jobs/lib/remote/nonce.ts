/**
 * Replay protection: remembering which signed requests were already seen
 * within the replay window.
 *
 * The store's interface and the bounded cache moved to @bunnery/common
 * (`@bunnery/common/envelope`); this module re-exports the
 * interface and binds the cache to @bunnery/jobs' `ConfigError`, unchanged.
 *
 * Browser-safe: @bunnery/common's envelope entry imports no Bun or Node API.
 */

import type {
  RemoteNonceCacheOptions,
  RemoteNonceStore,
} from "@bunnery/common/envelope";
import { remoteCodec } from "./signing";

export type {
  RemoteNonceCacheOptions,
  RemoteNonceStore,
} from "@bunnery/common/envelope";

/**
 * A bounded in-memory {@link RemoteNonceStore}. Nonces are held in insertion
 * order, which is near enough expiry order (every expiry is the signature's
 * timestamp plus one window), so expired ones are dropped from the front as
 * new ones arrive: constant work per call, never a sweep. Throws @bunnery/jobs'
 * `ConfigError` for a `max` that is not a positive integer.
 */
export function createRemoteNonceCache(
  options?: RemoteNonceCacheOptions,
): RemoteNonceStore {
  return remoteCodec.createRemoteNonceCache(options);
}
