/**
 * The security UI's step-up page's address (kingsloob1/bun-node#966), from
 * the UI's `basePath` alone, so an app can name it as @bunnery/auth's
 * `sessionStepUp({ challenge })` before either the API or the UI exists.
 * `securityUi()` takes its `basePath` and its `stepUpUrl` from here, so the
 * two cannot drift apart.
 *
 * Pure and browser-safe, so `/security/browser` exports it too: its only
 * imports are @bunnery/contract's `ConfigError` (the class @bunnery/common re-exports,
 * a class and nothing else) and the browser kit's mount-path rule
 * (`lib/kit/browser/mountPath.ts`, no import).
 */
import type { ConfigFail } from "../kit/browser/mountPath";
import { ConfigError } from "@bunnery/contract";
import { normalizeMountPath } from "../kit/browser/mountPath";

/** The step-up page's path under the UI's `basePath`. */
const STEP_UP_PAGE = "/step-up";

/** Every option error is `ConfigError` (@bunnery/contract's, which @bunnery/common re-exports), as @bunnery/security throws. */
const fail: ConfigFail = (message, context) =>
  new ConfigError(message, context);

/**
 * The UI's `basePath`, checked and normalised: an absolute path of plain
 * segments, not the root, without a trailing slash. `securityUi()`'s rule.
 * Shared by `securityUi()` and {@link securityStepUpUrl}; not a package entry.
 *
 * @throws ConfigError for anything else.
 * @internal
 */
export function normalizeBasePath(value: unknown): string {
  return normalizeMountPath(value, "basePath", "UI", fail);
}

/**
 * The step-up page's URL for a security UI mounted at `basePath`:
 * `"<basePath>/step-up"`, with `basePath` normalised as `securityUi()` does
 * (`"/admin/security/"` gives `"/admin/security/step-up"`). It is the
 * `ui.stepUpUrl` of `securityUi({ basePath, stepUp: { endpoint } })`, known
 * before the UI is made, so @bunnery/auth's `sessionStepUp` can name it as its
 * `challenge` without a variable filled in later:
 *
 * ```ts
 * const stepUpPage = securityStepUpUrl("/admin/security");
 * const api = createSecurityApi({ stepUp: sessionStepUp(auth, { challenge: stepUpPage }), ... });
 * const ui = securityUi({ api, basePath: "/admin/security", stepUp: { endpoint: handler.basePath } });
 * ```
 *
 * The page exists only when `securityUi()` is given `stepUp`.
 *
 * @throws ConfigError for a `basePath` `securityUi()` refuses,
 * with the same message.
 */
export function securityStepUpUrl(basePath: string): string {
  return `${normalizeBasePath(basePath)}${STEP_UP_PAGE}`;
}
