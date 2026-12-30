/**
 * Cloudflare Turnstile's widget, drawn explicitly from its script on
 * `challenges.cloudflare.com`. In a module of its own: a page using
 * Turnstile bundles no other provider's code.
 */
import type { CaptchaProblemProvider } from "./captchaProblem";
import { hostedGlobal } from "./dom";
import { hostedWidget, siteKeyOf } from "./loader";
import type { CaptchaLoader, HostedApi } from "./loader";
import { memberOf } from "./read";

/** Turnstile's form field. */
const FIELD = "cf-turnstile-response";

/** Turnstile's API, once its script has run. */
function api(): HostedApi | undefined {
  return hostedGlobal<HostedApi>("turnstile");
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
    const given = memberOf(descriptor.data, "action");
    const action =
      descriptor.action ?? (typeof given === "string" ? given : undefined);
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
