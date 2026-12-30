/**
 * Google reCAPTCHA's widgets: v2 (the checkbox, and the invisible badge),
 * drawn explicitly, and v3, executed at the action. In a module of its
 * own: a page using reCAPTCHA bundles no other provider's code.
 */
import type { JsonValue } from "@bunnery/contract";
import type { CaptchaProblemProvider } from "./captchaProblem";
import { hostedGlobal } from "./dom";
import { hostedWidget, loadScript, siteKeyOf } from "./loader";
import type {
  CaptchaLoader,
  CaptchaWidget,
  HostedApi,
  LoadCaptchaScriptOptions,
} from "./loader";
import { memberOf } from "./read";

/** reCAPTCHA's form field. */
const FIELD = "g-recaptcha-response";

/** A v3 action Google accepts. */
const ACTION = /^[\w/]{1,100}$/;

/** reCAPTCHA's API, once its script has run. */
interface RecaptchaApi extends HostedApi {
  /** Calls back once the API is ready. */
  ready: (callback: () => void) => void;
  /** v3: a token for `siteKey` at `action`. */
  execute: (
    siteKeyOrId?: string | number,
    options?: { action: string },
  ) => Promise<string>;
}

/** reCAPTCHA's API, once its script has run. */
function api(): RecaptchaApi | undefined {
  return hostedGlobal<RecaptchaApi>("grecaptcha");
}

/** The host to load from: one of Google's two, never another. */
function hostOf(host: JsonValue | undefined): string {
  if (host === undefined || host === null) return "www.google.com";
  if (host !== "www.google.com" && host !== "www.recaptcha.net") {
    throw new TypeError(
      `reCAPTCHA: host must be "www.google.com" or "www.recaptcha.net"; got ${JSON.stringify(host)}`,
    );
  }
  return host;
}

/** Options for {@link executeRecaptcha}. */
export interface ExecuteRecaptchaOptions {
  /** The v3 site key. */
  readonly siteKey: string;
  /** The action the token is for, which the server checks: letters, digits, `/` and `_`. */
  readonly action: string;
  /** The page's CSP nonce, set on the script. Default: none. */
  readonly nonce?: string;
  /** `www.google.com` (the default) or `www.recaptcha.net`, where Google's domain is blocked. */
  readonly host?: string;
}

/**
 * reCAPTCHA v3: loads the script for `siteKey` once, then gets a token at
 * `action`. Call it when the person acts (on submit), never at load: a v3
 * token is valid for two minutes, and single use. Rejects when the script
 * does not load; throws a `TypeError` for an action Google refuses or a
 * host other than Google's two.
 */
export async function executeRecaptcha(
  options: ExecuteRecaptchaOptions,
): Promise<string> {
  const { siteKey, action } = options;
  if (typeof siteKey !== "string" || siteKey === "") {
    throw new TypeError("executeRecaptcha(): siteKey is required");
  }
  if (typeof action !== "string" || !ACTION.test(action)) {
    throw new TypeError(
      `executeRecaptcha(): action must be letters, digits, "/" and "_"; got ${JSON.stringify(action)}`,
    );
  }
  const host = hostOf(options.host);
  await loadScript(
    `https://${host}/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`,
    options.nonce,
    // A reCAPTCHA script already on the page counts: Google supports one
    // version per page, so it is this key's.
    () => typeof api()?.execute === "function",
  );
  const grecaptcha = api();
  if (grecaptcha === undefined) {
    throw new Error("reCAPTCHA's script loaded without its API");
  }
  await new Promise<void>((resolve) => {
    grecaptcha.ready(resolve);
  });
  return await grecaptcha.execute(siteKey, { action });
}

/** The version a reCAPTCHA descriptor's data names. */
function versionOf(descriptor: CaptchaProblemProvider): JsonValue | undefined {
  return memberOf(descriptor.data, "version");
}

/**
 * Google reCAPTCHA: draws a descriptor whose field is
 * `g-recaptcha-response` and whose data names `version: 2` or `3`. v2 is
 * the checkbox, or with `size: "invisible"` the badge, run when the token
 * is asked for; v3 draws nothing, and gets a fresh token at the action
 * each time {@link CaptchaWidget.token} is called.
 */
export const recaptchaLoader: CaptchaLoader = {
  id: "recaptcha",
  accepts: (descriptor: CaptchaProblemProvider) =>
    descriptor.field === FIELD &&
    (versionOf(descriptor) === 2 || versionOf(descriptor) === 3),
  script: (options: LoadCaptchaScriptOptions) =>
    `https://${hostOf(options.host)}/recaptcha/api.js?render=explicit`,
  ready: () => typeof api()?.render === "function",
  render: (element, descriptor, options = {}) => {
    const siteKey = siteKeyOf(descriptor, "reCAPTCHA");
    const host = hostOf(memberOf(descriptor.data, "host"));
    if (versionOf(descriptor) === 3) {
      const given = memberOf(descriptor.data, "action");
      const action =
        descriptor.action ?? (typeof given === "string" ? given : "challenge");
      let removed = false;
      const widget: CaptchaWidget = {
        token: async () => {
          if (removed) throw new Error("the reCAPTCHA widget was removed");
          return await executeRecaptcha({
            siteKey,
            action,
            host,
            ...(options.nonce === undefined ? {} : { nonce: options.nonce }),
          });
        },
        reset: () => {},
        remove: () => {
          removed = true;
        },
      };
      return widget;
    }
    const given = memberOf(descriptor.data, "size");
    const size =
      given === "compact" || given === "invisible" ? given : "normal";
    return hostedWidget(
      {
        name: "reCAPTCHA",
        loader: recaptchaLoader,
        api,
        params: { sitekey: siteKey, size },
        invisible: size === "invisible",
      },
      element,
      { ...options, host },
    );
  },
};
