/**
 * Reading a failed answer: better-auth's `{ code, message }` (with `fields`
 * from @bunnery/auth's field rules), a request defence's problem, a limit's
 * wait, or no answer at all, into one {@link AuthProblem} the pages word
 * through {@link errorText}. An unknown code is shown as "Something went
 * wrong" and logged to the console with its code, never its body.
 */
import type { Text } from "../kit/i18n/context";
import { isAbort } from "./useCall";
import { errorText } from "./text/errors";

/** One wrong field, as the field rules report it. */
export interface FieldProblem {
  /** The field's name. */
  readonly name: string;
  /** The app's own message for it, in English. */
  readonly message: string;
  /** The translation key the app named for the message, or `null`. */
  readonly key: string | null;
  /** The rule's values (`{ limit }`, `{ step, base }`), the key's arguments; empty without any. */
  readonly params: Readonly<Record<string, string | number>>;
}

/** The rule's values in a wrong field's `params`: each a string or a number. */
function readParams(
  value: Unchecked,
): Readonly<Record<string, string | number>> {
  const params: Record<string, string | number> = {};
  const given = readFields(value);
  if (given === undefined) return params;
  for (const [name, each] of Object.entries(given)) {
    if (typeof each === "string" || typeof each === "number") {
      params[name] = each;
    }
  }
  return params;
}

/** A failed call, read. */
export interface AuthProblem {
  /** The text key the pages show. */
  readonly key: ErrorKey;
  /** better-auth's code (or the problem's), as it came; `null` without one. */
  readonly code: string | null;
  /** The HTTP status; `0` when no answer arrived. */
  readonly status: number;
  /** Seconds to wait before trying again, when the answer said; otherwise `null`. */
  readonly retryAfter: number | null;
  /** The wrong fields, when the answer named them. */
  readonly fields: readonly FieldProblem[];
  /** The server's message for a validation failure (the app's own words), else `null`. */
  readonly message: string | null;
}

/** A key of {@link errorText}. */
export type ErrorKey = keyof (typeof errorText)["messages"];

/** better-auth codes worded alike, under one key. */
const ALIASES: Readonly<Record<string, ErrorKey>> = {
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "USER_ALREADY_EXISTS",
  INVALID_REDIRECT_URL: "INVALID_CALLBACK_URL",
  INVALID_ERROR_CALLBACK_URL: "INVALID_CALLBACK_URL",
  INVALID_NEW_USER_CALLBACK_URL: "INVALID_CALLBACK_URL",
  INVALID_ORIGIN: "originRefused",
  MISSING_OR_NULL_ORIGIN: "originRefused",
  // `encryptedRoute()` refusing a plain request: the pages lack `encryption`.
  ENCRYPTION_REQUIRED: "encryptionRequired",
  CROSS_SITE_NAVIGATION_LOGIN_BLOCKED: "originRefused",
  ACCOUNT_TEMPORARILY_LOCKED: "locked",
  ACCOUNT_LOCKED: "locked",
  TOO_MANY_ATTEMPTS: "tooMany",
  TOO_MANY_REQUESTS: "tooMany",
  CAPTCHA_REQUIRED: "captcha",
  CAPTCHA_FAILED: "captcha",
  captcha_required: "captcha",
  captcha_failed: "captcha",
  captcha_unavailable: "unavailable",
  // better-auth's captcha plugin: no token, or a refused one.
  MISSING_RESPONSE: "captcha",
  VERIFICATION_FAILED: "captcha",
  OTP_NOT_CONFIGURED: "OTP_NOT_ENABLED",
  TOTP_NOT_ENABLED: "OTP_NOT_ENABLED",
  TOTP_NOT_CONFIGURED: "OTP_NOT_ENABLED",
  BACKUP_CODES_NOT_ENABLED: "OTP_NOT_ENABLED",
  INVALID_OTP: "INVALID_CODE",
  OTP_EXPIRED: "OTP_HAS_EXPIRED",
  CHALLENGE_NOT_FOUND: "AUTHENTICATION_FAILED",
  LINKED_ACCOUNT_ALREADY_EXISTS: "SOCIAL_ACCOUNT_ALREADY_LINKED",
  AUTH_CANCELLED: "AUTHENTICATION_FAILED",
};

/** Any value a field can hold before it is checked. */
type Unchecked =
  string | number | boolean | bigint | symbol | object | null | undefined;

/** An answer's own fields, by name, before they are checked. */
type Fields = Readonly<Record<string, Unchecked>>;

/** Whether `value` is a plain object (not an array): its fields are then whatever they hold. */
function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether `value` is an array: its items are then whatever they hold. */
function isItems(value: unknown): value is readonly Unchecked[] {
  return Array.isArray(value);
}

/** The own fields of `value` when it is a plain object (not an array), else `undefined`. */
function readFields(value: unknown): Fields | undefined {
  return isFields(value) ? value : undefined;
}

/** The items of `value` when it is an array, else `[]`. */
function readItems(value: Unchecked): readonly Unchecked[] {
  return isItems(value) ? value : [];
}

/** Whether `code` has a text of its own. */
function isErrorKey(code: string): code is ErrorKey {
  return Object.hasOwn(errorText.messages, code);
}

/** The seconds a `Retry-After` or `x-retry-after` header asks for, or `null`. */
export function retryAfterOf(headers: Headers | undefined): number | null {
  const raw =
    headers?.get("x-retry-after") ?? headers?.get("retry-after") ?? null;
  if (raw === null) return null;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

/** Codes already logged, so a repeated failure does not flood the console. */
const logged = new Set<string>();

/** The key for `code` at `status`. */
function keyOf(code: string | null, status: number): ErrorKey {
  if (code !== null) {
    if (isErrorKey(code)) return code;
    const alias = ALIASES[code];
    if (alias !== undefined) return alias;
  }
  if (status === 429) return "tooMany";
  if (status === 403 && code === null) return "blocked";
  if (status === 502 || status === 503 || status === 504) return "unavailable";
  if (code !== null && !logged.has(code)) {
    logged.add(code);
    console.warn(`@bunnery/ui/auth: no text for the error code ${code}`, {
      status,
    });
  }
  return "unknown";
}

/**
 * better-auth's message, with no code, for a change of e-mail address it
 * cannot confirm: it has no `sendVerificationEmail`.
 */
const UNSENT_VERIFICATION_MESSAGE = "Verification email isn't enabled";

/** The organization plugin's code for invitations kept from an account whose e-mail address is not confirmed. */
export const UNVERIFIED_FOR_INVITATIONS =
  "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION";

/**
 * The code a failed answer's body carries (better-auth's `code`, or an
 * `error` string), or `null`. Reads no text, so it logs nothing.
 */
export function codeOf<TError>(error: TError): string | null {
  const body = readFields(error);
  if (body === undefined) return null;
  if (typeof body.code === "string") return body.code;
  return typeof body.error === "string" ? body.error : null;
}

/**
 * Reads a failed result (`{ ok: false, status, error, headers }`) into an
 * {@link AuthProblem}.
 */
export function problemOf<TError>(result: {
  readonly status: number;
  readonly error: TError;
  readonly headers?: Headers;
}): AuthProblem {
  const body = readFields(result.error) ?? {};
  const code = codeOf(result.error);
  const fields: FieldProblem[] = [];
  for (const item of readItems(body.fields)) {
    const field = readFields(item);
    if (
      field !== undefined &&
      typeof field.name === "string" &&
      typeof field.message === "string"
    ) {
      fields.push({
        name: field.name,
        message: field.message,
        key: typeof field.key === "string" ? field.key : null,
        params: readParams(field.params),
      });
    }
  }
  const message =
    code === "VALIDATION_ERROR" && typeof body.message === "string"
      ? body.message
      : null;
  let key =
    code === null && body.message === UNSENT_VERIFICATION_MESSAGE
      ? "VERIFICATION_EMAIL_NOT_ENABLED"
      : keyOf(code, result.status);
  const retryAfter = retryAfterOf(result.headers);
  if (key === "tooMany" && retryAfter !== null && retryAfter > 0) {
    key = "tooManyIn";
  }
  return { key, code, status: result.status, retryAfter, fields, message };
}

/** A thrown failure (no answer arrived) as an {@link AuthProblem}; `null` for an abort, which no page reports. */
export function problemFromThrown<TError>(error: TError): AuthProblem | null {
  if (isAbort(error)) return null;
  return {
    key: "network",
    code: null,
    status: 0,
    retryAfter: null,
    fields: [],
    message: null,
  };
}

/** The sentence a page shows for `problem`. */
export function problemSentence(
  t: Text<(typeof errorText)["messages"]>,
  problem: AuthProblem,
): string {
  if (problem.message !== null) return problem.message;
  if (problem.key === "tooManyIn") {
    return t("tooManyIn", { seconds: problem.retryAfter ?? 0 });
  }
  return t(problem.key);
}
