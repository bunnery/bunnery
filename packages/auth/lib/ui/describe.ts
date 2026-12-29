/**
 * `describeAuth(auth)`: what a better-auth instance serves, as the plain JSON
 * the sign-in pages read ({@link AuthUiDescription}). Read from
 * `auth.options` and `await auth.$context` one known field at a time, never
 * by copying an object, so no secret and no function can reach it. Computed
 * once per instance (and `authBase`), so a request never walks the options.
 *
 * better-auth's option shapes are not a public contract: every read here is
 * defended, and a read that finds nothing it knows hides a page rather than
 * showing a broken one.
 */
import type { AuthInstance, BunAuthOptions } from "../types";
import type { WarningKind } from "../options";
import type { FieldType } from "./fieldText";
import type { AuthUiDescription, AuthUiField } from "./types";
import { ConfigError } from "@bunnery/common/lib/errors";
import { resolveLogger } from "@bunnery/common/lib/logging";
import { assertAuthInstance, instanceBasePath } from "../options";
import {
  defaultMessages,
  labelFromName,
  placeholderForType,
  TEXT_TYPES,
} from "./fieldText";
import { markedDescription } from "./marker";

/** better-auth's defaults where an option is unset. */
const DEFAULT_MIN_PASSWORD = 8;
const DEFAULT_MAX_PASSWORD = 128;
const DEFAULT_FRESH_AGE_SECONDS = 60 * 60 * 24;
const DEFAULT_LAST_METHOD_COOKIE = "better-auth.last_used_login_method";
const DEFAULT_CAPTCHA_ENDPOINTS = [
  "/sign-up/email",
  "/sign-in/email",
  "/request-password-reset",
];

/** Options for {@link describeAuth} and `describeAuthHandler`. */
type DescribeOptions = Pick<BunAuthOptions, "warn" | "logger"> & {
  /**
   * better-auth's base URL as the browser calls it. Defaults to the
   * instance's base path on the page's own origin (`/api/auth`); give an
   * absolute URL when the pages are served from another origin.
   */
  authBase?: string;
};

/** A plugin as `auth.options.plugins` holds it: its id, and its options where it keeps them. */
interface PluginLike {
  readonly id?: unknown;
  readonly options?: unknown;
}

/** What `describeAuth` reads of the resolved context. */
interface ContextLike {
  readonly socialProviders?: readonly {
    readonly id?: unknown;
    readonly name?: unknown;
  }[];
}

/** better-auth's field attributes, as far as a description reads them. */
interface FieldAttributes {
  readonly type?: unknown;
  readonly required?: unknown;
  readonly input?: unknown;
  readonly returned?: unknown;
  readonly defaultValue?: unknown;
  readonly validator?: { readonly input?: unknown };
}

/** The descriptions made so far: per instance, per `authBase`. */
const cache = new WeakMap<object, Map<string, Promise<AuthUiDescription>>>();

/** A one-off warning sink for one instance. */
type Warn = (
  kind: WarningKind,
  message: string,
  fields?: Record<string, unknown>,
) => void;

/** A plain object's own value at `key`, or `undefined`. */
function read(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/** `value` when it is a non-empty string, else `null`. */
function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** `value` when it is a finite number, else `null`. */
function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Freezes `value` and everything in it. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/** A validator's own JSON Schema (Standard JSON Schema's `input()`), or `null`. */
function validatorJsonSchema(
  validator: unknown,
): Record<string, unknown> | null {
  const converter = read(read(validator, "~standard"), "jsonSchema");
  const input = read(converter, "input");
  if (typeof input !== "function") return null;
  try {
    const schema: unknown = (input as (options: object) => unknown).call(
      converter,
      { target: "draft-2020-12" },
    );
    return typeof schema === "object" && schema !== null
      ? (schema as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A plain field's type for the form, or `null` when no form can show it. */
function plainType(
  type: unknown,
  schema: Record<string, unknown> | null,
): FieldType | null {
  if (Array.isArray(type)) {
    return type.length > 0 && type.every((item) => typeof item === "string")
      ? "select"
      : null;
  }
  switch (type) {
    case "string": {
      if (Array.isArray(schema?.enum)) return "select";
      const format = schema?.format;
      if (format === "email") return "email";
      if (format === "uri" || format === "url") return "url";
      return "text";
    }
    case "number":
      return schema?.type === "integer" ? "integer" : "number";
    case "boolean":
      return "boolean";
    case "date":
      return "date";
    default:
      return null;
  }
}

/** A JSON value a plain field may start with, or `null`. */
function plainDefault(
  value: unknown,
  type: FieldType,
): AuthUiField["defaultValue"] {
  if (typeof value === "function" || value === undefined || value === null) {
    return null;
  }
  if (type === "boolean") return typeof value === "boolean" ? value : null;
  if (type === "integer" || type === "number") return finite(value);
  return typeof value === "string" ? value : null;
}

/**
 * Describes a field the app declared as better-auth's own
 * `additionalFields` entry: its type, required and default, `input: false`
 * (never shown) and `returned: false` (not on the profile), and the rules of
 * its validator when the library describes itself as JSON Schema. A field
 * without a validator has no rule the server enforces, which is warned
 * about.
 */
function describePlainField(
  name: string,
  attributes: FieldAttributes,
  warn: Warn,
): AuthUiField | null {
  if (attributes.input === false) return null;
  const validator = attributes.validator?.input;
  const schema =
    validator === undefined ? null : validatorJsonSchema(validator);
  const type = plainType(attributes.type, schema);
  if (type === null) return null;
  const isText = TEXT_TYPES.has(type);
  const schemaEnum: unknown = schema?.enum;
  const enumValues: readonly string[] | null = Array.isArray(attributes.type)
    ? attributes.type.filter((item): item is string => typeof item === "string")
    : Array.isArray(schemaEnum) &&
        schemaEnum.every((item: unknown) => typeof item === "string")
      ? schemaEnum
      : null;
  const minLength = isText ? finite(schema?.minLength) : null;
  const maxLength = isText ? finite(schema?.maxLength) : null;
  const pattern = isText ? text(schema?.pattern) : null;
  const numeric = type === "integer" || type === "number";
  const min = numeric ? finite(schema?.minimum) : null;
  const max = numeric ? finite(schema?.maximum) : null;
  const label = labelFromName(name);
  const placeholder = placeholderForType(type, min);
  if (validator === undefined) {
    warn(
      "unvalidated-field",
      `@bunnery/auth: the user field "${name}" has no validator, so better-auth ` +
        `stores whatever value a client sends (a string for a number, a value ` +
        `outside its list). Declare it with authFields() from ` +
        `@bunnery/auth/fields, or give it a validator.`,
      { field: name },
    );
  }
  if (placeholder === null && (isText || numeric)) {
    warn(
      "field-without-placeholder",
      `@bunnery/auth: the user field "${name}" has no example to show as its ` +
        `placeholder. Declare it with authFields() and a placeholder, or give ` +
        `one with the sign-in UI's fields option.`,
      { field: name },
    );
  }
  const limits = { minLength, maxLength, min, max, step: null };
  return {
    name,
    type,
    label,
    placeholder,
    help: null,
    required: attributes.required === true,
    defaultValue: plainDefault(attributes.defaultValue, type),
    options:
      enumValues === null
        ? null
        : enumValues.map((value) => ({ value, label: value })),
    minLength,
    maxLength,
    pattern,
    min,
    max,
    step: null,
    unique: false,
    signUp: true,
    profile: attributes.returned === false ? false : "edit",
    autocomplete: null,
    inputMode: null,
    enforced: schema !== null,
    messages: defaultMessages(type, label, limits),
  };
}

/** The app's own user fields, declared ones by their own description. */
function describeFields(additional: unknown, warn: Warn): AuthUiField[] {
  if (typeof additional !== "object" || additional === null) return [];
  const fields: AuthUiField[] = [];
  for (const [name, entry] of Object.entries(additional)) {
    const declared = markedDescription(entry);
    if (declared !== undefined) {
      if (declared.placeholder === null && declared.type !== "boolean") {
        const choice =
          declared.type === "select" || declared.type === "multiselect";
        if (!choice) {
          warn(
            "field-without-placeholder",
            `@bunnery/auth: the user field "${name}" has no placeholder. Give it ` +
              `a realistic example in authFields(), so the form shows the ` +
              `format it expects.`,
            { field: name },
          );
        }
      }
      fields.push(declared);
      continue;
    }
    if (typeof entry !== "object" || entry === null) continue;
    const described = describePlainField(name, entry as FieldAttributes, warn);
    if (described !== null) fields.push(described);
  }
  return fields;
}

/** The plugin with `id`, or `undefined`. */
function plugin(
  plugins: readonly PluginLike[],
  id: string,
): PluginLike | undefined {
  return plugins.find((candidate) => candidate.id === id);
}

/** Builds the description; {@link describeAuth} caches it. */
async function build(
  auth: AuthInstance,
  authBase: string,
  warn: Warn,
): Promise<AuthUiDescription> {
  const options = auth.options as Record<string, unknown>;
  const context = (await (auth.$context as Promise<unknown>)) as ContextLike;
  const plugins = (
    Array.isArray(options.plugins) ? options.plugins : []
  ) as readonly PluginLike[];

  const emailAndPassword = options.emailAndPassword;
  const email = read(emailAndPassword, "enabled") === true;
  const verifyEmail =
    email && read(emailAndPassword, "requireEmailVerification") === true;
  const signUpEnabled =
    email && read(emailAndPassword, "disableSignUp") !== true;
  const reset =
    email && typeof read(emailAndPassword, "sendResetPassword") === "function";

  const genericOAuth = plugin(plugins, "generic-oauth");
  const oauthIds = new Set<string>();
  const oauthConfig = read(genericOAuth?.options, "config");
  if (Array.isArray(oauthConfig)) {
    for (const entry of oauthConfig) {
      const id = text(read(entry, "providerId"));
      if (id !== null) oauthIds.add(id);
    }
  }
  const social: AuthUiDescription["signIn"]["social"][number][] = [];
  const seen = new Set<string>();
  for (const provider of context.socialProviders ?? []) {
    const id = text(provider?.id);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    social.push({
      id,
      name: text(provider.name) ?? id,
      kind: oauthIds.has(id) ? "oauth2" : "social",
    });
  }
  for (const id of oauthIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    social.push({ id, name: id, kind: "oauth2" });
  }

  const lastLogin = plugin(plugins, "last-login-method");
  const twoFactor = plugin(plugins, "two-factor");
  const captcha = plugin(plugins, "captcha");
  const organization = plugin(plugins, "organization");
  const user = options.user;
  const fields = describeFields(read(user, "additionalFields"), warn);
  const verificationSender =
    typeof read(options.emailVerification, "sendVerificationEmail") ===
    "function";

  const allowCreate = read(
    organization?.options,
    "allowUserToCreateOrganization",
  );
  const captchaEndpoints = read(captcha?.options, "endpoints");

  if (signUpEnabled && !verifyEmail) {
    warn(
      "account-enumeration",
      "@bunnery/auth: sign-up is on and e-mail verification is not required, so " +
        "signing up with an address already in use answers that it is taken: " +
        "anyone can learn who has an account. Set emailAndPassword: { " +
        "requireEmailVerification: true } in betterAuth({...}), and the sign-up " +
        "page says the same thing either way.",
    );
  }
  if (text(read(options.onAPIError, "errorURL")) === null) {
    warn(
      "error-page",
      "@bunnery/auth: onAPIError.errorURL is not set, so a failed social sign-in " +
        "or an expired link lands on better-auth's own error page. Point it at " +
        "the sign-in UI's error page (authUiLinks(...).error from " +
        "@bunnery/ui/auth).",
    );
  }
  // better-auth changes an address only by e-mailing a link, or, with
  // `updateEmailWithoutVerification`, an unconfirmed one at once: without a
  // sender every other change answers 400.
  const changeEmailOn = read(read(user, "changeEmail"), "enabled") === true;
  const changeUnconfirmed =
    read(read(user, "changeEmail"), "updateEmailWithoutVerification") === true;
  if (changeEmailOn && !verificationSender) {
    warn(
      "change-email-without-sender",
      changeUnconfirmed
        ? "@bunnery/auth: user.changeEmail is on but " +
            "emailVerification.sendVerificationEmail is not set, so better-auth " +
            "changes an unconfirmed address at once and refuses to change a " +
            "confirmed one, which the account page then says it cannot do. " +
            "Give sendVerificationEmail a function that e-mails the url it is " +
            "handed."
        : "@bunnery/auth: user.changeEmail is on but " +
            "emailVerification.sendVerificationEmail is not set, so better-auth " +
            "refuses every change of address and the account page leaves the " +
            "change out. Give sendVerificationEmail a function that e-mails the " +
            "url it is handed.",
    );
  }
  if (email && !reset) {
    warn(
      "reset-without-sender",
      "@bunnery/auth: emailAndPassword.sendResetPassword is not set, so nobody " +
        "can reset a forgotten password and the sign-in pages offer no " +
        "forgot-password link. Give it a function that e-mails the url it is " +
        "handed.",
    );
  }

  return deepFreeze({
    version: 1,
    authBase,
    signIn: {
      email,
      username: plugin(plugins, "username") !== undefined,
      phone: plugin(plugins, "phone-number") !== undefined,
      magicLink: plugin(plugins, "magic-link") !== undefined,
      emailCode: plugin(plugins, "email-otp") !== undefined,
      passkey: plugin(plugins, "passkey") !== undefined,
      social,
      lastMethodCookie:
        lastLogin === undefined
          ? null
          : (text(read(lastLogin.options, "cookieName")) ??
            DEFAULT_LAST_METHOD_COOKIE),
    },
    signUp: {
      enabled: signUpEnabled,
      verifyEmail,
      fields: fields.filter((field) => field.signUp),
    },
    password: {
      minLength:
        finite(read(emailAndPassword, "minPasswordLength")) ??
        DEFAULT_MIN_PASSWORD,
      maxLength:
        finite(read(emailAndPassword, "maxPasswordLength")) ??
        DEFAULT_MAX_PASSWORD,
      reset,
    },
    emailVerification: {
      enabled: verificationSender,
      resend: verificationSender,
    },
    twoFactor: {
      enabled: twoFactor !== undefined,
      otp:
        typeof read(read(twoFactor?.options, "otpOptions"), "sendOTP") ===
        "function",
      backupCodes: twoFactor !== undefined,
      issuer: text(read(twoFactor?.options, "issuer")),
    },
    account: {
      profileFields: fields.filter((field) => field.profile !== false),
      changeEmail: changeEmailOn && (verificationSender || changeUnconfirmed),
      deleteUser: read(read(user, "deleteUser"), "enabled") === true,
      linkSocial:
        social.length > 0 &&
        read(read(options.account, "accountLinking"), "enabled") !== false,
      passkeys: plugin(plugins, "passkey") !== undefined,
      freshAgeSeconds:
        finite(read(options.session, "freshAge")) ?? DEFAULT_FRESH_AGE_SECONDS,
    },
    organization: {
      enabled: organization !== undefined,
      allowCreate: organization !== undefined && allowCreate !== false,
    },
    captcha:
      captcha === undefined
        ? null
        : {
            provider: text(read(captcha.options, "provider")) ?? "unknown",
            siteKey: text(read(captcha.options, "siteKey")),
            action: text(read(captcha.options, "expectedAction")),
            endpoints:
              Array.isArray(captchaEndpoints) &&
              captchaEndpoints.length > 0 &&
              captchaEndpoints.every(
                (item): item is string => typeof item === "string",
              )
                ? [...captchaEndpoints]
                : [...DEFAULT_CAPTCHA_ENDPOINTS],
          },
  } satisfies AuthUiDescription);
}

/** Checks `authBase`: a path starting with one `/`, or an http(s) URL. */
function resolveAuthBase(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value === "string") {
    if (value.startsWith("/") && !value.startsWith("//")) {
      return value.replace(/\/+$/, "") || "/";
    }
    try {
      const url = new URL(value);
      if (
        (url.protocol === "http:" || url.protocol === "https:") &&
        url.username === "" &&
        url.password === ""
      ) {
        return value.replace(/\/+$/, "");
      }
    } catch {
      // Refused below.
    }
  }
  throw new ConfigError(
    "describeAuth(): authBase must be a path starting with / or an http(s) URL",
    { authBase: value },
  );
}

/**
 * Describes what `auth` serves for sign-in pages: the ways to sign in, the
 * sign-up and profile fields, the password rules, and which account pages
 * it supports ({@link AuthUiDescription}). Plain JSON, with no secret and no
 * function, computed once per instance and cached, so it is cheap to call on
 * every request. Logs a warning (once each) for a setting that makes the
 * pages leak who has an account, land errors on better-auth's own page,
 * offer no password reset, or show a field with no placeholder or no rules.
 * Never changes the configuration.
 *
 * ```ts
 * const description = await describeAuth(auth);
 * ```
 *
 * @throws @bunnery/common's `ConfigError` when `auth` is not a better-auth
 * instance or `authBase` is neither a path nor an http(s) URL.
 */
export function describeAuth(
  auth: AuthInstance,
  options: DescribeOptions = {},
): Promise<AuthUiDescription> {
  assertAuthInstance(auth, "describeAuth()");
  const authBase = resolveAuthBase(options.authBase, instanceBasePath(auth));
  let byBase = cache.get(auth);
  if (byBase === undefined) {
    byBase = new Map();
    cache.set(auth, byBase);
  }
  const cached = byBase.get(authBase);
  if (cached !== undefined) return cached;
  const enabled = options.warn ?? true;
  if (typeof enabled !== "boolean") {
    throw new ConfigError("describeAuth(): warn must be a boolean", {
      warn: enabled,
    });
  }
  const logger = resolveLogger(options.logger).child({}, { name: "bun-auth" });
  // Once per kind, and per field for the field warnings.
  const warned = new Set<string>();
  const warn: Warn = (kind, message, fields) => {
    const key = `${kind}:${typeof fields?.field === "string" ? fields.field : ""}`;
    if (!enabled || warned.has(key)) return;
    warned.add(key);
    logger.warn(message, { warning: kind, ...fields });
  };
  const made = build(auth, authBase, warn);
  byBase.set(authBase, made);
  // A failed build is not kept: the next call tries again.
  made.catch(() => {
    if (byBase.get(authBase) === made) byBase.delete(authBase);
  });
  return made;
}
