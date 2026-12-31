/**
 * hCaptcha's widget, drawn explicitly from its script on `js.hcaptcha.com`.
 * In a module of its own: a page using hCaptcha bundles no other
 * provider's code.
 */
import type { CaptchaProblemProvider } from "./captchaProblem";
import { hostedGlobal } from "./dom";
import { hostedWidget, siteKeyOf } from "./loader";
import type { CaptchaLoader, HostedApi } from "./loader";

/** hCaptcha's form field. */
const FIELD = "h-captcha-response";

/** hCaptcha's API, once its script has run. */
function api(): HostedApi | undefined {
  return hostedGlobal<HostedApi>("hcaptcha");
}

/**
 * hCaptcha: draws a descriptor whose field is `h-captcha-response`. Its
 * script is loaded with `recaptchacompat=off`, so it never defines
 * `grecaptcha` beside a reCAPTCHA widget.
 */
export const hcaptchaLoader: CaptchaLoader = {
  id: "hcaptcha",
  accepts: (descriptor: CaptchaProblemProvider) => descriptor.field === FIELD,
  script: () =>
    "https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off",
  ready: () => typeof api()?.render === "function",
  render: (element, descriptor, options = {}) =>
    hostedWidget(
      {
        name: "hCaptcha",
        loader: hcaptchaLoader,
        api,
        params: { sitekey: siteKeyOf(descriptor, "hCaptcha") },
        invisible: false,
      },
      element,
      options,
    ),
};
