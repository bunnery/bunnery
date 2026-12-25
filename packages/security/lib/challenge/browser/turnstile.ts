/**
 * Cloudflare Turnstile's widget, drawn explicitly from its script on
 * `challenges.cloudflare.com`. In a module of its own: a page using
 * Turnstile bundles no other provider's code.
 */
import type { CaptchaProblemProvider } from "./captchaProblem";
import { hostedWidget, siteKeyOf } from "./loader";
import type { CaptchaLoader, HostedApi } from "./loader";

/** Turnstile's form field. */
const FIELD = "cf-turnstile-response";

/** Turnstile's API, once its script has run. */
function api(): HostedApi | undefined {
  return (globalThis as { turnstile?: HostedApi }).turnstile;
}

/**
 * Cloudflare Turnstile: draws a descriptor whose field is
 * `cf-turnstile-response`, at the refusal's `action` (or its data's).
 * Turnstile refreshes an expired token itself; an invisible or
 * non-interactive widget (a site key's mode) solves without a click.
 */
export const turnstileLoader: CaptchaLoader = {
  id: "turnstile",
  accepts: (descriptor: CaptchaProblemProvider) => descriptor.field === FIELD,
  script: () =>
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
  ready: () => typeof api()?.render === "function",
  render: (element, descriptor, options = {}) => {
    const data = descriptor.data as { action?: unknown } | null;
    const action =
      descriptor.action ??
      (typeof data?.action === "string" ? data.action : undefined);
    return hostedWidget(
      {
        name: "Turnstile",
        loader: turnstileLoader,
        api,
        params: {
          sitekey: siteKeyOf(descriptor, "Turnstile"),
          ...(action === undefined ? {} : { action }),
          "response-field-name": descriptor.field,
        },
        invisible: false,
      },
      element,
      options,
    );
  },
};
