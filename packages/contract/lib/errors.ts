/**
 * The configuration error every package of bunnery throws for a caller's
 * mistake (bunnery/bunnery#966). It lives here, in the dependency-free
 * and browser-safe core, so a browser entry can throw the very class a
 * server one does: @bunnery/common re-exports it from its `lib/errors` and its
 * root, unchanged, so `instanceof` holds across every spelling.
 */

/**
 * An option is missing, malformed or contradictory: a configuration mistake,
 * never a runtime failure — the fix is to the configuration, not a retry.
 * @bunnery/jobs keeps its own `ConfigError` (a `JobsError`); the modules of
 * @bunnery/jobs' that moved to @bunnery/common throw this one, and @bunnery/jobs' shims
 * translate it back (`packages/jobs/lib/api/spec/security.ts`).
 */
export class ConfigError extends Error {
  /** The offending values, safe to log. */
  // eslint-disable-next-line no-restricted-syntax -- a diagnostic sink: any value an error names, logged as is; the class cannot take a type per call
  readonly details?: Record<string, unknown>;

  constructor(
    /** What is wrong, and ideally how to fix it. */
    message: string,
    /** The offending values, safe to log. */
    // eslint-disable-next-line no-restricted-syntax -- a diagnostic sink: any value an error names, logged as is; the class cannot take a type per call
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ConfigError";
    if (details !== undefined) {
      this.details = details;
    }
  }
}
