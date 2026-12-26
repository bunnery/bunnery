/**
 * Command shims: a published package that is only a command, such as
 * `create-bunnery`, whose `bun create bunnery` runs @bunnery/create's
 * command. It has a `bin` and no `exports`, so nothing can import it: no
 * declarations to build, no import spellings for the consumer check, and no
 * API for the skill to describe. The release, the skill and the gate read
 * this one rule. A shim that gains `exports` is a package again, and every
 * check of one applies to it.
 */

/** The manifest fields the rule reads. */
export interface ShimManifest {
  /** The package's commands: a path, or names to paths. */
  bin?: string | Record<string, string>;
  /** What the package lets others import. */
  exports?: unknown;
}

/** True when `manifest` is a command shim: a `bin`, and no `exports`. */
export function isCommandShim(manifest: ShimManifest): boolean {
  const { bin } = manifest;
  const hasBin =
    typeof bin === "string"
      ? bin.length > 0
      : bin !== undefined && bin !== null && Object.keys(bin).length > 0;
  return hasBin && manifest.exports === undefined;
}
