/**
 * The contract between `authUi()` (server, `lib/auth/`) and the sign-in
 * pages (`app/auth/`): the configuration the server resolves once per mount
 * and inlines into the HTML shell as
 * `<script type="application/json" id="bun-auth-ui-config" nonce="…">`,
 * which the pages read before their first request. It must stay free of
 * runtime imports beyond constants: both sides import it, and the app side
 * is bundled for the browser.
 */
import type { UiI18nConfig } from "../../kit/browser/i18n/types";
import type { UiShell } from "../../kit/browser/mount";
import type { UiLayout, UiTheme } from "../../kit/browser/shared";
import type { AuthDescription } from "./description";

/** Id of the `<script type="application/json">` element carrying {@link AuthUiConfig}. */
export const AUTH_UI_CONFIG_ELEMENT_ID = "bun-auth-ui-config";

/** The pages the `pages` option may hide. */
export const AUTH_UI_HIDEABLE_PAGES = ["signUp", "forgotPassword"] as const;

/** How the sign-in pages present one of the app's own fields (the `fields` option): presentation only, never a rule. */
interface FieldPresentation {
  /** The label in place of the field's own, or `null`. */
  readonly label: string | null;
  /** The placeholder in place of the field's own, or `null`. */
  readonly placeholder: string | null;
  /** The help text in place of the field's own, or `null`. */
  readonly help: string | null;
  /** Where it sits among the fields: lower first, then the declared order. `null` keeps the declared place. */
  readonly order: number | null;
  /** Whether the pages leave it out (an optional field only: the server would refuse a sign-up without a required one). */
  readonly hidden: boolean;
}

/** The app's brand on the sign-in pages (the `brand` option). */
interface Brand {
  /** The app's name: the logo's `alt` text and the page title's suffix. */
  readonly name: string;
  /** The logo: a path on the app's origin, or a `data:image/svg+xml` URL; `null` for the name in text. */
  readonly logo: string | null;
  /** The logo on a dark background, or `null` for `logo` in both. */
  readonly logoDark: string | null;
  /** Where the logo links (the app's home page), or `null` for no link. */
  readonly homeUrl: string | null;
}

/** The hosts a CAPTCHA widget's script loads from and calls, as the page's CSP lists them. */
export interface AuthUiCaptchaHosts {
  /** `script-src`: the widget's scripts. */
  readonly script: readonly string[];
  /** `frame-src`: the widget's frames. */
  readonly frame: readonly string[];
  /** `connect-src`: what the widget's script calls. */
  readonly connect: readonly string[];
}

/**
 * The CAPTCHA the pages may draw: better-auth's `captcha` plugin's widget
 * (sent with its endpoints), and the hosts of every widget a request
 * defence may ask for (the `captcha` option's `widgets`).
 */
export interface AuthUiCaptcha {
  /**
   * The plugin's widget, in the shape a CAPTCHA refusal lists one, or
   * `null` without the plugin (or one the pages cannot draw).
   */
  readonly widget: {
    /** The widget: `turnstile`, `hcaptcha` or `recaptcha`. */
    readonly provider: string;
    /** The form field its token fills (`cf-turnstile-response`). */
    readonly field: string;
    /** The action its token is made for, when better-auth checks one. */
    readonly action?: string;
    /** What it needs to be drawn: `{ siteKey }`, and reCAPTCHA's `version`. */
    readonly data: {
      /** The public site key. */
      readonly siteKey: string;
      /** reCAPTCHA's version, `2` or `3`. */
      readonly version?: 2 | 3;
    };
  } | null;
  /** The better-auth paths sent with the widget's token (wildcards as better-auth reads them). */
  readonly endpoints: readonly string[];
  /** The hosts the widgets load from, which the page's CSP allows. */
  readonly hosts: AuthUiCaptchaHosts;
}

/** Resolved configuration handed to the browser. Never carries secrets. */
export interface AuthUiConfig {
  /** Shape version of this object, bumped on a breaking change. Currently `1`. */
  readonly version: 1;
  /** Page title (`"Sign in"` by default); the page's `<title>` adds the brand's name after it. */
  readonly title: string;
  /** Absolute path the pages are mounted at, no trailing slash (`"/auth"`). Their routes live under it. */
  readonly basePath: string;
  /** Path the hashed assets are served from (`"/auth/assets"`). */
  readonly assetsPath: string;
  /** What the app's better-auth instance serves, as `describeAuth()` from `@bunnery/auth/ui` describes it. */
  readonly description: AuthDescription;
  /** Where a person goes after signing in when no safe `returnTo` was given. */
  readonly afterSignIn: string;
  /** Where a person goes after signing out; `null` for the sign-in page. */
  readonly afterSignOut: string | null;
  /** The query parameter that carries where to go after signing in (`"returnTo"`). */
  readonly returnParam: string;
  /** The absolute origins a `returnTo` may name besides the page's own. */
  readonly returnOrigins: readonly string[];
  /** The pages the app hid: `false` hides one the instance serves. */
  readonly pages: {
    readonly [K in (typeof AUTH_UI_HIDEABLE_PAGES)[number]]: boolean;
  };
  /** The two-factor prompt's options (the `twoFactor` option, checked). */
  readonly twoFactor: {
    /** Whether the prompt shows "Trust this device". */
    readonly trustDevice: boolean;
  };
  /** Presentation of the app's own fields, by name. */
  readonly fields: Readonly<Record<string, FieldPresentation>>;
  /** The page frame: a centred card. */
  readonly frame: "card";
  /** The app's brand, or `null` for none. */
  readonly brand: Brand | null;
  /** Initial colour scheme. */
  readonly theme: UiTheme;
  /** Where the account pages' content sits on a wide screen (the `layout` option, checked). */
  readonly layout: UiLayout;
  /** How much of its own frame the UI draws (the `shell` option, checked). */
  readonly shell: UiShell;
  /**
   * The CAPTCHA the pages draw (the `captcha` option and better-auth's
   * plugin), or `null` for none; absent from a config written before it
   * existed.
   */
  readonly captcha?: AuthUiCaptcha | null;
  /**
   * The public key the served pages encrypt their calls to better-auth
   * with, and the audience they name (the `encryption` option); `null` for
   * plain requests, and absent from a config written before it existed. A
   * mount and an embed ignore it: they take the host's `encryptor`.
   */
  readonly encryption?: {
    /** The decryptor's public key (`bxp1.…`). */
    readonly publicKeys: string;
    /** The name the decryptor checks, when it checks one. */
    readonly audience?: string;
  } | null;
  /**
   * The step-up handler "Confirm it's you" calls (the `stepUp` option), or
   * `null` without it; absent from a config written before it existed.
   */
  readonly stepUp?: {
    /** Its base path on the pages' origin, no trailing slash (`"/api/auth-step-up"`). */
    readonly endpoint: string;
  } | null;
  /**
   * The language options (`locale`, `fallbackLocale`, `locales`,
   * `messages`), checked; absent from a config written before they existed.
   */
  readonly i18n?: UiI18nConfig;
}

/**
 * Whether `value` is a description the sign-in pages can read: an object of
 * version `1` with each part they rely on. A description from a newer
 * `@bunnery/auth` (another version) is refused, and the pages say sign-in
 * is unavailable rather than guess.
 */
export function isAuthUiDescription(value: unknown): value is AuthDescription {
  if (typeof value !== "object" || value === null) return false;
  if (!("version" in value) || value.version !== 1) return false;
  if (!("authBase" in value) || typeof value.authBase !== "string") {
    return false;
  }
  if (
    !("signIn" in value && isObject(value.signIn)) ||
    !("signUp" in value && isObject(value.signUp)) ||
    !("password" in value && isObject(value.password)) ||
    !("emailVerification" in value && isObject(value.emailVerification)) ||
    !("twoFactor" in value && isObject(value.twoFactor)) ||
    !("account" in value && isObject(value.account)) ||
    !("organization" in value && isObject(value.organization))
  ) {
    return false;
  }
  const { signIn, signUp, password, account } = value;
  return (
    "social" in signIn &&
    Array.isArray(signIn.social) &&
    "fields" in signUp &&
    Array.isArray(signUp.fields) &&
    "profileFields" in account &&
    Array.isArray(account.profileFields) &&
    "minLength" in password &&
    typeof password.minLength === "number" &&
    "maxLength" in password &&
    typeof password.maxLength === "number" &&
    "captcha" in value &&
    (value.captcha === null || typeof value.captcha === "object")
  );
}

/** Whether `member` is an object (not `null`). */
function isObject(member: unknown): member is object {
  return typeof member === "object" && member !== null;
}
