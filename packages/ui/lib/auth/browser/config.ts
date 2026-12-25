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
  const description = value as Partial<Record<keyof AuthDescription, unknown>>;
  if (description.version !== 1) return false;
  if (typeof description.authBase !== "string") return false;
  for (const part of [
    "signIn",
    "signUp",
    "password",
    "emailVerification",
    "twoFactor",
    "account",
    "organization",
  ] as const) {
    if (typeof description[part] !== "object" || description[part] === null) {
      return false;
    }
  }
  const signIn = description.signIn as Record<string, unknown>;
  const signUp = description.signUp as Record<string, unknown>;
  const password = description.password as Record<string, unknown>;
  const account = description.account as Record<string, unknown>;
  return (
    Array.isArray(signIn.social) &&
    Array.isArray(signUp.fields) &&
    Array.isArray(account.profileFields) &&
    typeof password.minLength === "number" &&
    typeof password.maxLength === "number" &&
    (description.captcha === null || typeof description.captcha === "object")
  );
}
