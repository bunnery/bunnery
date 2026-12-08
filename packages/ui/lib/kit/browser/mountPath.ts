/**
 * The mount-path rule every UI's server function applies to its `basePath`
 * (and `apiUrl`, `stepUp.endpoint`), and the type of the error factory it
 * throws through. Browser-safe, with no import: `securityStepUpUrl` applies
 * it from `/security/browser` (#966). `lib/kit/options.ts` re-exports both.
 */

/**
 * Makes the error a refused option throws: each UI passes its domain's
 * `ConfigError` (the shape `AssetsFail` and `UnauthorizedConfigError` have too).
 */
export type ConfigFail = (
  /** What is wrong, starting with the option's name. */
  message: string,
  /** The offending values, for the error's context. */
  context: Record<string, unknown>,
) => Error;

/** A path segment `basePath` may contain — the @bunnery/jobs API's own rule. */
const PATH_SEGMENT = /^[\w.~-]+$/;

/**
 * Validates and normalises an absolute mount path, as the @bunnery/jobs API
 * validates its `basePath`: absolute, trailing slashes dropped, not `"/"`, and
 * only segments of letters, digits, `_`, `.`, `~` and `-`. `what` names the
 * option in the message; `owner` is what would answer for every route of the
 * host at `"/"` (`"UI"`, `"viewer"`).
 */
export function normalizeMountPath(
  value: unknown,
  what: string,
  owner: string,
  fail: ConfigFail,
): string {
  if (typeof value !== "string" || !value.startsWith("/")) {
    throw fail(`${what} must be an absolute path starting with "/"`, {
      value,
    });
  }
  const trimmed = value.replace(/\/+$/, "");
  if (trimmed === "") {
    throw fail(
      `${what} may not be "/": the ${owner}'s catch-all would answer for every GET route of the host`,
      { value },
    );
  }
  for (const segment of trimmed.slice(1).split("/")) {
    if (!PATH_SEGMENT.test(segment) || segment === "." || segment === "..") {
      throw fail(
        `${what} may only contain "/"-separated segments of letters, digits, "_", ".", "~" and "-"`,
        { value },
      );
    }
  }
  return trimmed;
}
