/**
 * The warning for a CAPTCHA token verified twice: by @bunnery/security's
 * CAPTCHA check ahead of better-auth, and by better-auth's own `captcha`
 * plugin. A token is good once, so the second check fails every sign-in on
 * those routes. @bunnery/auth only warns; it changes neither.
 *
 * The plugin does not expose the endpoints it covers, so the warning reads
 * the outcome instead: @bunnery/security verified the request's token, and
 * better-auth then refused it with the plugin's `VERIFICATION_FAILED`.
 */
import type { AuthInstance } from "./types";
import type { RequestSecurityProbe, SecurityLoader } from "./limiter";
import { loadRequestSecurity } from "./limiter";

/** The CAPTCHA outcomes of @bunnery/security that sent the token to a provider. */
const VERIFIED: ReadonlySet<string> = new Set([
  "passed",
  "failed",
  "unverified",
  "escalated",
]);

/** better-auth's `captcha` plugin's code for a token its provider refused. */
const PLUGIN_REFUSED = "VERIFICATION_FAILED";

/** The warning's text. */
export function doubleCaptchaWarning(path: string, rule: string): string {
  return (
    `@bunnery/auth: better-auth's captcha plugin and @bunnery/security's ` +
    `CAPTCHA rule ${JSON.stringify(rule)} both verified the token on ${path}. ` +
    "A token is good once, so the second check fails every sign-in: keep " +
    "one of them on these routes."
  );
}

/** What the per-mount check found: the rule and path to warn about. */
export interface DoubleCaptcha {
  /** The request's path. */
  readonly path: string;
  /** The @bunnery/security CAPTCHA rule that verified the token first. */
  readonly rule: string;
}

/**
 * The per-mount check: `undefined` at once for an instance without the
 * `captcha` plugin, otherwise, for each request, whether the token was
 * verified twice. `original` is the request @bunnery/security saw (its
 * state is keyed on it), `response` better-auth's answer.
 */
export type DoubleCaptchaCheck = (
  original: Request,
  response: Response,
) => Promise<DoubleCaptcha | undefined>;

/** Whether `auth` has better-auth's `captcha` plugin. */
function hasCaptchaPlugin(auth: AuthInstance): boolean {
  const plugins = (auth.options as { plugins?: unknown }).plugins;
  return (
    Array.isArray(plugins) &&
    plugins.some(
      (plugin: unknown) =>
        typeof plugin === "object" &&
        plugin !== null &&
        (plugin as { id?: unknown }).id === "captcha",
    )
  );
}

/** Makes the per-mount {@link DoubleCaptchaCheck}, or `undefined` when the instance has no `captcha` plugin. */
export function createDoubleCaptchaCheck(
  auth: AuthInstance,
  load: SecurityLoader = loadRequestSecurity,
): DoubleCaptchaCheck | undefined {
  if (!hasCaptchaPlugin(auth)) return undefined;
  let probe: RequestSecurityProbe | null | undefined;
  return async (original, response) => {
    if (response.status !== 403) return undefined;
    if (probe === undefined) probe = load() ?? null;
    const captcha = probe?.(original)?.captcha;
    if (captcha === undefined || !VERIFIED.has(captcha.outcome)) {
      return undefined;
    }
    let code: unknown;
    try {
      code = ((await response.clone().json()) as { code?: unknown }).code;
    } catch {
      return undefined;
    }
    if (code !== PLUGIN_REFUSED) return undefined;
    return {
      path: new URL(original.url).pathname,
      rule: captcha.rule ?? "captcha",
    };
  };
}
