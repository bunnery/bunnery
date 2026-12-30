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
import type { LogFields } from "@bunnery/common";
import { ConfigError } from "@bunnery/common/lib/errors";
import { resolveLogger } from "@bunnery/common/lib/logging";
import { isArray } from "@bunnery/common/lib/utils/native";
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
  /** The plugin's id. */
  readonly id: string;
  /** Its options, when it keeps them as an object. */
  readonly options: object | undefined;
}

/** What `typeof` answers for a value, with a list told apart from other objects and `null` from both. */
type ValueKind =
  | "array"
  | "bigint"
  | "boolean"
  | "function"
  | "null"
  | "number"
  | "object"
  | "string"
  | "symbol"
  | "undefined";

/** The descriptions made so far: per instance, per `authBase`. */
const cache = new WeakMap<object, Map<string, Promise<AuthUiDescription>>>();

/** A one-off warning sink for one instance. */
type Warn = (kind: WarningKind, message: string, fields?: LogFields) => void;

/** `value` when it is an object, else `undefined`. */
function readObject(value: unknown): object | undefined {
  return typeof value === "object" && value !== null ? value : undefined;
}

/** The object `value` holds at `key`, or `undefined` (also when `value` is not an object). */
function readOption(value: unknown, key: string): object | undefined {
  return typeof value === "object" && value !== null
    ? readObject(Reflect.get(value, key))
    : undefined;
}

/** What kind of value `value` holds at `key` (`"undefined"` when `value` is not an object). */
function readKind(value: unknown, key: string): ValueKind {
  return typeof value === "object" && value !== null
    ? readValueKind(Reflect.get(value, key))
    : "undefined";
}

/** What kind of value `value` is. */
function readValueKind(value: unknown): ValueKind {
  if (value === null) return "null";
  if (isArray(value)) return "array";
  return typeof value;
}

/** The boolean `value` holds at `key`, or `undefined` when it holds none. */
function readFlag(value: unknown, key: string): boolean | undefined {
  return typeof value === "object" && value !== null
    ? readBoolean(Reflect.get(value, key))
    : undefined;
}

/** `value` when it is a boolean, else `undefined`. */
function readBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** The non-empty string `value` holds at `key`, else `null`. */
function readText(value: unknown, key: string): string | null {
  return typeof value === "object" && value !== null
    ? readNonEmpty(Reflect.get(value, key))
    : null;
}

/** `value` when it is a non-empty string, else `null`. */
function readNonEmpty(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** The finite number `value` holds at `key`, else `null`. */
function readNumber(value: unknown, key: string): number | null {
  return typeof value === "object" && value !== null
    ? readFinite(Reflect.get(value, key))
    : null;
}

/** `value` when it is a finite number, else `null`. */
function readFinite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The objects in the list `value` holds at `key` (none when it holds no list). */
function readObjects(value: unknown, key: string): object[] {
  return typeof value === "object" && value !== null
    ? readObjectList(Reflect.get(value, key))
    : [];
}

/** The objects in `value` when it is a list (none otherwise). */
function readObjectList(value: unknown): object[] {
  const objects: object[] = [];
  if (!isArray(value)) return objects;
  for (const item of value) {
    if (typeof item === "object" && item !== null) objects.push(item);
  }
  return objects;
}

/** The list of strings `value` holds at `key`, or `null` when it holds no list or one with another value. */
function readStrings(value: unknown, key: string): string[] | null {
  return typeof value === "object" && value !== null
    ? readStringList(Reflect.get(value, key))
    : null;
}

/** `value` when it is a list of strings, else `null`. */
function readStringList(value: unknown): string[] | null {
  if (!isArray(value)) return null;
  const strings: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    strings.push(item);
  }
  return strings;
}

/** The plugins an instance's options list, each with a string id. */
function readPlugins(options: object): PluginLike[] {
  const plugins: PluginLike[] = [];
  for (const entry of readObjects(options, "plugins")) {
    const id = readText(entry, "id");
    if (id !== null) {
      plugins.push({ id, options: readOption(entry, "options") });
    }
  }
  return plugins;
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
function readValidatorSchema(validator: object): object | null {
  const converter = readOption(
    readOption(validator, "~standard"),
    "jsonSchema",
  );
  if (converter === undefined) return null;
  return readSchemaAnswer(Reflect.get(converter, "input"), converter);
}

/** What `input`, called on `converter`, answers as a JSON Schema: an object, or `null` (also when it throws or is no function). */
function readSchemaAnswer(input: unknown, converter: object): object | null {
  if (typeof input !== "function") return null;
  try {
    return (
      readObject(
        Reflect.apply(input, converter, [{ target: "draft-2020-12" }]),
      ) ?? null
    );
  } catch {
    return null;
  }
}

/** A plain field's type for the form, or `null` when no form can show it. */
function plainType(
  attributes: object,
  schema: object | null,
): FieldType | null {
  if (readKind(attributes, "type") === "array") {
    const choices = readStrings(attributes, "type");
    return choices !== null && choices.length > 0 ? "select" : null;
  }
  switch (readText(attributes, "type")) {
    case "string": {
      if (readKind(schema, "enum") === "array") return "select";
      const format = readText(schema, "format");
      if (format === "email") return "email";
      if (format === "uri" || format === "url") return "url";
      return "text";
    }
    case "number":
      return readText(schema, "type") === "integer" ? "integer" : "number";
    case "boolean":
      return "boolean";
    case "date":
      return "date";
    default:
      return null;
  }
}

/** A JSON value a plain field may start with, or `null`. */
function readDefault(
  value: unknown,
  type: FieldType,
): AuthUiField["defaultValue"] {
  if (typeof value === "function" || value === undefined || value === null) {
    return null;
  }
  if (type === "boolean") return typeof value === "boolean" ? value : null;
  if (type === "integer" || type === "number") return readFinite(value);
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
  attributes: object,
  warn: Warn,
): AuthUiField | null {
  if (readFlag(attributes, "input") === false) return null;
  const validator = readOption(attributes, "validator");
  const unvalidated = readKind(validator, "input") === "undefined";
  const input = readOption(validator, "input");
  const schema = input === undefined ? null : readValidatorSchema(input);
  const type = plainType(attributes, schema);
  if (type === null) return null;
  const isText = TEXT_TYPES.has(type);
  const enumValues: readonly string[] | null =
    readKind(attributes, "type") === "array"
      ? readStrings(attributes, "type")
      : readStrings(schema, "enum");
  const minLength = isText ? readNumber(schema, "minLength") : null;
  const maxLength = isText ? readNumber(schema, "maxLength") : null;
  const pattern = isText ? readText(schema, "pattern") : null;
  const numeric = type === "integer" || type === "number";
  const min = numeric ? readNumber(schema, "minimum") : null;
  const max = numeric ? readNumber(schema, "maximum") : null;
  const label = labelFromName(name);
  const placeholder = placeholderForType(type, min);
  if (unvalidated) {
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
    required: readFlag(attributes, "required") === true,
    defaultValue: readDefault(Reflect.get(attributes, "defaultValue"), type),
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
    profile: readFlag(attributes, "returned") === false ? false : "edit",
    autocomplete: null,
    inputMode: null,
    enforced: schema !== null,
    messages: defaultMessages(type, label, limits),
  };
}

/** The app's own user fields, declared ones by their own description. */
function describeFields(
  additional: object | undefined,
  warn: Warn,
): AuthUiField[] {
  if (additional === undefined) return [];
  const fields: AuthUiField[] = [];
  for (const name of Object.keys(additional)) {
    const entry = readOption(additional, name);
    if (entry === undefined) continue;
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
    const described = describePlainField(name, entry, warn);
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
  const options: object = auth.options;
  const context: object = await auth.$context;
  const plugins = readPlugins(options);

  const emailAndPassword = readOption(options, "emailAndPassword");
  const email = readFlag(emailAndPassword, "enabled") === true;
  const verifyEmail =
    email && readFlag(emailAndPassword, "requireEmailVerification") === true;
  const signUpEnabled =
    email && readFlag(emailAndPassword, "disableSignUp") !== true;
  const reset =
    email && readKind(emailAndPassword, "sendResetPassword") === "function";

  const genericOAuth = plugin(plugins, "generic-oauth");
  const oauthIds = new Set<string>();
  for (const entry of readObjects(genericOAuth?.options, "config")) {
    const id = readText(entry, "providerId");
    if (id !== null) oauthIds.add(id);
  }
  const social: AuthUiDescription["signIn"]["social"][number][] = [];
  const seen = new Set<string>();
  for (const provider of readObjects(context, "socialProviders")) {
    const id = readText(provider, "id");
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    social.push({
      id,
      name: readText(provider, "name") ?? id,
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
  const user = readOption(options, "user");
  const fields = describeFields(readOption(user, "additionalFields"), warn);
  const verificationSender =
    readKind(
      readOption(options, "emailVerification"),
      "sendVerificationEmail",
    ) === "function";

  const allowCreate = readFlag(
    organization?.options,
    "allowUserToCreateOrganization",
  );
  const captchaEndpoints = readStrings(captcha?.options, "endpoints");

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
  if (readText(readOption(options, "onAPIError"), "errorURL") === null) {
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
  const changeEmail = readOption(user, "changeEmail");
  const changeEmailOn = readFlag(changeEmail, "enabled") === true;
  const changeUnconfirmed =
    readFlag(changeEmail, "updateEmailWithoutVerification") === true;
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
          : (readText(lastLogin.options, "cookieName") ??
            DEFAULT_LAST_METHOD_COOKIE),
    },
    signUp: {
      enabled: signUpEnabled,
      verifyEmail,
      fields: fields.filter((field) => field.signUp),
    },
    password: {
      minLength:
        readNumber(emailAndPassword, "minPasswordLength") ??
        DEFAULT_MIN_PASSWORD,
      maxLength:
        readNumber(emailAndPassword, "maxPasswordLength") ??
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
        readKind(readOption(twoFactor?.options, "otpOptions"), "sendOTP") ===
        "function",
      backupCodes: twoFactor !== undefined,
      issuer: readText(twoFactor?.options, "issuer"),
    },
    account: {
      profileFields: fields.filter((field) => field.profile !== false),
      changeEmail: changeEmailOn && (verificationSender || changeUnconfirmed),
      deleteUser: readFlag(readOption(user, "deleteUser"), "enabled") === true,
      linkSocial:
        social.length > 0 &&
        readFlag(
          readOption(readOption(options, "account"), "accountLinking"),
          "enabled",
        ) !== false,
      passkeys: plugin(plugins, "passkey") !== undefined,
      freshAgeSeconds:
        readNumber(readOption(options, "session"), "freshAge") ??
        DEFAULT_FRESH_AGE_SECONDS,
    },
    organization: {
      enabled: organization !== undefined,
      allowCreate: organization !== undefined && allowCreate !== false,
    },
    captcha:
      captcha === undefined
        ? null
        : {
            provider: readText(captcha.options, "provider") ?? "unknown",
            siteKey: readText(captcha.options, "siteKey"),
            action: readText(captcha.options, "expectedAction"),
            endpoints:
              captchaEndpoints !== null && captchaEndpoints.length > 0
                ? captchaEndpoints
                : [...DEFAULT_CAPTCHA_ENDPOINTS],
          },
  } satisfies AuthUiDescription);
}

/** Checks `authBase`: a path starting with one `/`, or an http(s) URL. */
function readAuthBase(value: unknown, fallback: string): string {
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
  const authBase = readAuthBase(options.authBase, instanceBasePath(auth));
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
