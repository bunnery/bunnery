/**
 * The sign-in pages' bundle: the kit's asset code (`lib/kit/assets.ts`)
 * bound to `app/auth/main.tsx` and `dist/auth/`, throwing @bunnery/common's
 * `ConfigError`.
 */
import type {
  AssetsFail,
  AssetSourceOptions as KitAssetSourceOptions,
  UiAssets,
} from "../kit/assets";
import { ConfigError } from "@bunnery/common";
import {
  resolveAssetSource as resolveKitAssetSource,
  uiDistDir,
  uiEntry,
} from "../kit/assets";

/** This UI's name in the kit: `app/auth/`, `dist/auth/`. */
const UI = "auth";

/** The pages' errors: @bunnery/common's `ConfigError`, a dependency, not a peer. */
const fail: AssetsFail = (message, context) =>
  new ConfigError(message, context);

/** The React app's entry point, built in memory without a `dist/`. */
export const DEFAULT_ENTRY = uiEntry(UI);

/** Where `scripts/build.ts` writes the bundle and where `authUi()` looks for it. */
export const DEFAULT_DIST_DIR = uiDistDir(UI);

/** Where `authUi()` gets its bundle from, and how. */
export type AssetSourceOptions = Omit<KitAssetSourceOptions, "ui" | "fail">;

/**
 * Resolves the bundle source when `authUi()` is called. A dist directory is
 * read synchronously right away, so a missing or corrupt one fails the call,
 * not the first request; an in-memory build is deferred to the first request.
 *
 * @throws ConfigError with `dev: false` and no dist, or a corrupt dist.
 */
export function resolveAssetSource(
  options: AssetSourceOptions,
): () => Promise<UiAssets> {
  return resolveKitAssetSource({ ...options, ui: UI, fail });
}
