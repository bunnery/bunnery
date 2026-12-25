/**
 * The sign-in pages' test configuration: a description as `describeAuth()`
 * gives it for an app with e-mail and password, sign-up, verification and
 * reset on, and the rest off; each test overrides what it needs.
 */
import type { AuthUiConfig } from "../../../lib/auth/browser/config";
import type { AuthDescription } from "../../../lib/auth/browser/description";
import type { UiI18nConfig } from "../../../lib/kit/browser/i18n/types";
import { DEFAULT_UI_LAYOUT } from "../../../lib/kit/browser/shared";

/** A description with the core password flows on. */
export function fixtureDescription(
  overrides: Partial<AuthDescription> = {},
): AuthDescription {
  return {
    version: 1,
    authBase: "/api/auth",
    signIn: {
      email: true,
      username: false,
      phone: false,
      magicLink: false,
      emailCode: false,
      passkey: false,
      social: [],
      lastMethodCookie: null,
    },
    signUp: { enabled: true, verifyEmail: true, fields: [] },
    password: { minLength: 8, maxLength: 128, reset: true },
    emailVerification: { enabled: true, resend: true },
    twoFactor: { enabled: false, otp: false, backupCodes: false, issuer: null },
    account: {
      profileFields: [],
      changeEmail: false,
      deleteUser: false,
      linkSocial: false,
      passkeys: false,
      freshAgeSeconds: 86_400,
    },
    organization: { enabled: false, allowCreate: false },
    captcha: null,
    ...overrides,
  };
}

/** English only, as `authUi()` resolves it with no language option, plus `messages`. */
export function fixtureI18n(
  messages: UiI18nConfig["messages"] = {},
): UiI18nConfig {
  return {
    option: "en",
    locale: "en",
    dir: "ltr",
    fallbackLocale: "en",
    locales: ["en"],
    messages,
    messagesPath: null,
  };
}

/** A configuration at `/auth`, over {@link fixtureDescription}. */
export function fixtureConfig(
  overrides: Partial<AuthUiConfig> = {},
): AuthUiConfig {
  return {
    version: 1,
    title: "Sign in",
    basePath: "/auth",
    assetsPath: "/auth/assets",
    description: fixtureDescription(),
    afterSignIn: "/",
    afterSignOut: null,
    returnParam: "returnTo",
    returnOrigins: [],
    pages: { signUp: true, forgotPassword: true },
    twoFactor: { trustDevice: false },
    fields: {},
    frame: "card",
    brand: null,
    theme: "system",
    layout: DEFAULT_UI_LAYOUT,
    shell: "full",
    i18n: fixtureI18n(),
    ...overrides,
  };
}

/** A page holding `config` the way `authUi()` inlines it, and the `#root` the pages render into. */
export function writeShell(config: unknown): void {
  document.body.innerHTML = "";
  const script = document.createElement("script");
  script.type = "application/json";
  script.id = "bun-auth-ui-config";
  script.textContent = JSON.stringify(config);
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(script, root);
}
