/**
 * The CAPTCHA the sign-in pages draw: the `captcha` option checked, the
 * widget for better-auth's `captcha` plugin built from the instance's
 * description, and the hosts the page's CSP lets the widgets load from.
 */
import type { AuthUiDescription } from "@bunnery/auth/ui";
import type { ConfigFail } from "../kit/options";
import type { AuthUiOptions } from "./types";
import type { AuthUiCaptcha, AuthUiCaptchaHosts } from "./browser/config";

/** The widgets a request defence may ask the pages to draw (the `captcha.widgets` option). */
export const AUTH_UI_CAPTCHA_WIDGETS = [
  "turnstile",
  "hcaptcha",
  "recaptcha",
] as const;

/** One of {@link AUTH_UI_CAPTCHA_WIDGETS}. */
export type AuthUiCaptchaWidgetName = (typeof AUTH_UI_CAPTCHA_WIDGETS)[number];

/** The `captcha` option, checked. */
export interface ResolvedCaptchaOptions {
  /** The site key for a provider whose better-auth options carry none, or `null`. */
  readonly siteKey: string | null;
  /** reCAPTCHA's version. */
  readonly version: 2 | 3;
  /** The widgets a request defence may ask for. */
  readonly widgets: readonly AuthUiCaptchaWidgetName[];
}

/** What each widget's script loads and calls, for the page's CSP. */
const HOSTS: Readonly<Record<AuthUiCaptchaWidgetName, AuthUiCaptchaHosts>> = {
  turnstile: {
    script: ["https://challenges.cloudflare.com"],
    frame: ["https://challenges.cloudflare.com"],
    connect: ["https://challenges.cloudflare.com"],
  },
  hcaptcha: {
    script: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
    frame: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
    connect: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
  },
  recaptcha: {
    script: [
      "https://www.google.com/recaptcha/",
      "https://www.gstatic.com/recaptcha/",
    ],
    frame: [
      "https://www.google.com/recaptcha/",
      "https://recaptcha.google.com/recaptcha/",
    ],
    connect: ["https://www.google.com/recaptcha/"],
  },
};

/** A widget's hosts (the tests compare them with @bunnery/security's). */
export function captchaHostsOf(
  widget: AuthUiCaptchaWidgetName,
): AuthUiCaptchaHosts {
  return HOSTS[widget];
}

/** better-auth's provider ids, and the widget and form field each is drawn with. */
const PLUGIN_PROVIDERS: Readonly<
  Record<string, { widget: AuthUiCaptchaWidgetName; field: string }>
> = {
  "cloudflare-turnstile": {
    widget: "turnstile",
    field: "cf-turnstile-response",
  },
  hcaptcha: { widget: "hcaptcha", field: "h-captcha-response" },
  "google-recaptcha": { widget: "recaptcha", field: "g-recaptcha-response" },
};

/** The option's keys. */
const KEYS = ["siteKey", "version", "widgets"];

/** Checks the `captcha` option. */
export function resolveCaptchaOptions(
  input: AuthUiOptions["captcha"],
  fail: ConfigFail,
): ResolvedCaptchaOptions {
  if (input === undefined) return { siteKey: null, version: 3, widgets: [] };
  // Checked at run time too: a caller without types may pass anything.
  if (typeof input !== "object" || input === null || isList(input)) {
    throw fail("captcha must be an object", { captcha: input });
  }
  const options = input;
  for (const key of Object.keys(options)) {
    if (!KEYS.includes(key)) {
      throw fail(`captcha.${key} is not an option (${KEYS.join(", ")})`, {
        key,
      });
    }
  }
  const { siteKey, version, widgets } = options;
  if (
    siteKey !== undefined &&
    (typeof siteKey !== "string" || siteKey.trim() === "")
  ) {
    throw fail("captcha.siteKey must be a non-empty string", { siteKey });
  }
  if (version !== undefined && version !== 2 && version !== 3) {
    throw fail("captcha.version must be 2 or 3", { version });
  }
  const names: AuthUiCaptchaWidgetName[] = [];
  if (widgets !== undefined) {
    if (!isList(widgets)) {
      throw fail("captcha.widgets must be an array", { widgets });
    }
    for (const name of widgets) {
      if (typeof name !== "string" || !isWidgetName(name)) {
        throw fail(
          `captcha.widgets may name ${AUTH_UI_CAPTCHA_WIDGETS.map((n) => `"${n}"`).join(", ")}`,
          { widget: name },
        );
      }
      if (!names.includes(name)) names.push(name);
    }
  }
  return {
    siteKey: typeof siteKey === "string" ? siteKey.trim() : null,
    version: version === 2 ? 2 : 3,
    widgets: names,
  };
}

/** Joins hosts without repeats, in order. */
function merge(lists: readonly AuthUiCaptchaHosts[]): AuthUiCaptchaHosts {
  const pick = (part: keyof AuthUiCaptchaHosts): string[] => [
    ...new Set(lists.flatMap((hosts) => hosts[part])),
  ];
  return {
    script: pick("script"),
    frame: pick("frame"),
    connect: pick("connect"),
  };
}

/**
 * The page's CAPTCHA from the instance's description and the option: the
 * plugin's widget and endpoints, and the hosts of every widget the page may
 * draw; `null` when there is none of either. `warn` is told why a plugin's
 * CAPTCHA cannot be drawn (better-auth then refuses those forms).
 */
export function pageCaptcha(
  described: AuthUiDescription["captcha"],
  options: ResolvedCaptchaOptions,
  warn: (message: string, fields: { readonly provider: string }) => void,
): AuthUiCaptcha | null {
  let widget: AuthUiCaptcha["widget"] = null;
  let endpoints: readonly string[] = [];
  const drawn: AuthUiCaptchaWidgetName[] = [...options.widgets];
  if (described !== null) {
    const provider = PLUGIN_PROVIDERS[described.provider];
    const siteKey = described.siteKey ?? options.siteKey;
    const refused = described.endpoints.join(", ");
    if (provider === undefined) {
      warn(
        `authUi(): the pages cannot draw better-auth's "${described.provider}" CAPTCHA, so better-auth will refuse ${refused} from them`,
        { provider: described.provider },
      );
    } else if (siteKey === null) {
      warn(
        `authUi(): better-auth's captcha plugin (${described.provider}) carries no site key; set authUi({ captcha: { siteKey } }), or better-auth will refuse ${refused} from the pages`,
        { provider: described.provider },
      );
    } else {
      if (
        described.siteKey !== null &&
        options.siteKey !== null &&
        described.siteKey !== options.siteKey
      ) {
        warn(
          "authUi(): captcha.siteKey differs from the site key in better-auth's captcha plugin; the plugin's is used",
          { provider: described.provider },
        );
      }
      const recaptcha = provider.widget === "recaptcha";
      // reCAPTCHA v2's tokens name no action.
      const action =
        recaptcha && options.version === 2 ? null : described.action;
      widget = {
        provider: provider.widget,
        field: provider.field,
        ...(action === null ? {} : { action }),
        data: {
          siteKey,
          ...(recaptcha ? { version: options.version } : {}),
        },
      };
      endpoints = described.endpoints;
      if (!drawn.includes(provider.widget)) drawn.push(provider.widget);
    }
  }
  if (widget === null && drawn.length === 0) return null;
  return {
    widget,
    endpoints,
    hosts: merge(drawn.map((name) => HOSTS[name])),
  };
}

/** Whether `name` is one of {@link AUTH_UI_CAPTCHA_WIDGETS}. */
function isWidgetName(name: string): name is AuthUiCaptchaWidgetName {
  return AUTH_UI_CAPTCHA_WIDGETS.some((widget) => widget === name);
}

/** Whether `value` is an array, its declared type kept (`Array.isArray` would read it as `any[]`). */
function isList<T>(value: T): boolean {
  return Array.isArray(value);
}
