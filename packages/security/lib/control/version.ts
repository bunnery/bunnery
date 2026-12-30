/**
 * @bunnery/security's own release, read once from its `package.json` (beside
 * `lib/` in the repository and in the published package), for `/meta`:
 * the managed rule set ships with the package, so this is its version too.
 */

import { isRecord } from "../policy/unchecked";

/** The cached version. */
let cached: string | undefined;

/** The `version` of a parsed `package.json`; `"0.0.0"` when it has none. */
function readVersion(manifest: unknown): string {
  return isRecord(manifest) && typeof manifest.version === "string"
    ? manifest.version
    : "0.0.0";
}

/** @bunnery/security's `version` (its `package.json`'s). */
export function securityPackageVersion(): string {
  cached ??= readVersion(import.meta.require("../../package.json"));
  return cached;
}
