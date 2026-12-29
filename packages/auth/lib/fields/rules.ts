/**
 * The rules of one declared field, compiled once at setup into a checker:
 * the type and its format, the options, the lengths, the pattern, the range
 * and the step, in that order, then the app's own `schema`. Every sign-up
 * and profile save runs it, so it reads nothing from the declaration per
 * call: the limits, the regular expression and the messages are captured
 * when it is made, and each answer has one shape.
 *
 * The sign-in pages' `checkField` (in @bunnery/ui) applies the same rules in
 * the same order and answers the same message; a test runs both over one
 * table of values.
 */
import type { StandardSchemaV1 } from "@bunnery/common";
import { isArray } from "@bunnery/common/lib/utils/native";
import type { FieldMessages } from "../ui/fieldText";
import type { AuthUiField } from "../ui/types";

/**
 * The rule a refused value broke, as the server's answer names it: one of
 * the rules a declaration words (`messages`' keys), `readOnly` for a
 * profile save that changes a field the profile only shows, or `schema` for
 * the app's own Standard Schema.
 */
export type FieldKeyword = keyof FieldMessages | "readOnly" | "schema";

/** The values a broken rule names, as the server's answer carries them. */
export type FieldParams = Readonly<Record<string, string | number>>;

/** What a field's own rules store: trimmed text, a number, a boolean, a `Date` for a date, the chosen options, `null` for an empty optional field. */
export type FieldOwnValue = string | number | boolean | Date | string[] | null;

/** What a field's Standard Schema answers for a value that passed: its output, as the schema types it. */
export type FieldSchemaOutput = StandardSchemaV1.InferOutput<StandardSchemaV1>;

/** What a refusal says about one field, beside its name. */
export interface FieldFailure {
  /** What to do about it, in English: the rule's message (an app's own, or the default). */
  readonly message: string;
  /** The rule broken. */
  readonly keyword: FieldKeyword;
  /** The translation key the app named for the rule's message, when it named one. */
  readonly key?: string;
  /** The rule's values (`{ limit: 80 }`; `{ step, base }` for `step`), for a rule that has any. */
  readonly params?: FieldParams;
}

/** A checker's answer: the value to store, or the first rule it breaks. */
export interface FieldCheck {
  /** The message of the first broken rule, or `null` when the value passes. */
  readonly message: string | null;
  /** The first broken rule, worded and named, or `null` when the value passes. */
  readonly failure: FieldFailure | null;
  /** The value to store: what the field's rules (or its schema, when it has one) made of the value; `undefined` on a failed check. */
  readonly value: FieldOwnValue | FieldSchemaOutput | undefined;
}

/** Checks one value of one field. */
export type FieldChecker = <TValue>(value: TValue) => FieldCheck;

/** `YYYY-MM-DD`. */
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** An e-mail address: something, `@`, a domain with a dot, no spaces. */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/** A phone number: an optional `+`, then digits, spaces, `-`, `.` and brackets, at least 4 digits. */
const TEL = /^\+?[\d\s().-]+$/;

/** How many code points `text` has (what a person counts as characters). */
export function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

/** Whether `text` is a real calendar date as `YYYY-MM-DD`. */
export function isDate(text: string): boolean {
  const parts = DATE.exec(text);
  if (parts === null) return false;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Whether `text` is an http(s) address. */
function isWebAddress(text: string): boolean {
  if (!/^https?:\/\//i.test(text)) return false;
  try {
    const url = new URL(text);
    return url.hostname !== "";
  } catch {
    return false;
  }
}

/** Whether `text` reads as a phone number (at least 4 digits). */
function isPhone(text: string): boolean {
  if (!TEL.test(text)) return false;
  let digits = 0;
  for (const char of text) if (char >= "0" && char <= "9") digits++;
  return digits >= 4 && digits <= 20;
}

/** Whether `value - base` is a whole number of `step`s, within rounding. */
function onStep(value: number, base: number, step: number): boolean {
  const steps = (value - base) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
}

/** A failed check with `failure`. */
function fail(failure: FieldFailure): FieldCheck {
  return { message: failure.message, failure, value: undefined };
}

/** A passed check storing `value`. */
function pass<TValue>(value: TValue): FieldCheck {
  return { message: null, failure: null, value };
}

/**
 * The values `rule` names for `field`: the limit of a length or a range
 * (a number, or a date as `YYYY-MM-DD`), a step and the value it counts
 * from, nothing for the other rules. The sign-in pages compute the same.
 */
export function ruleParams(
  field: AuthUiField,
  rule: keyof FieldMessages,
): FieldParams | undefined {
  switch (rule) {
    case "minLength":
      return field.minLength === null ? undefined : { limit: field.minLength };
    case "maxLength":
      return field.maxLength === null ? undefined : { limit: field.maxLength };
    case "min":
      return field.min === null ? undefined : { limit: field.min };
    case "max":
      return field.max === null ? undefined : { limit: field.max };
    case "step":
      return field.step === null
        ? undefined
        : {
            step: field.step,
            base: typeof field.min === "number" ? field.min : 0,
          };
    default:
      return undefined;
  }
}

/** The failure of each of `field`'s rules, made once: its message, keyword, the app's key and the rule's values. */
export function ruleFailures(
  field: AuthUiField,
): Readonly<Record<keyof FieldMessages, FieldFailure>> {
  const one = (rule: keyof FieldMessages): FieldFailure => {
    const key = field.messageKeys?.[rule];
    const params = ruleParams(field, rule);
    return Object.freeze({
      message: field.messages[rule],
      keyword: rule,
      ...(key === undefined ? {} : { key }),
      ...(params === undefined ? {} : { params: Object.freeze(params) }),
    });
  };
  return {
    required: one("required"),
    type: one("type"),
    minLength: one("minLength"),
    maxLength: one("maxLength"),
    pattern: one("pattern"),
    min: one("min"),
    max: one("max"),
    step: one("step"),
    unique: one("unique"),
  };
}

/**
 * Compiles `field`'s rules (and `schema`, a synchronous Standard Schema run
 * after them on a value that passed) into a checker. `required` overrides
 * the field's own, to check a default value as an optional one.
 */
export function compileField(
  field: AuthUiField,
  schema?: StandardSchemaV1,
  required: boolean = field.required,
): FieldChecker {
  const { type } = field;
  // Each rule's refusal made once, so a request only picks one.
  const failures = ruleFailures(field);
  const failed: Readonly<Record<keyof FieldMessages, FieldCheck>> = {
    required: fail(failures.required),
    type: fail(failures.type),
    minLength: fail(failures.minLength),
    maxLength: fail(failures.maxLength),
    pattern: fail(failures.pattern),
    min: fail(failures.min),
    max: fail(failures.max),
    step: fail(failures.step),
    unique: fail(failures.unique),
  };
  const minLength = field.minLength;
  const maxLength = field.maxLength;
  const pattern =
    field.pattern === null ? null : new RegExp(field.pattern, "u");
  const min = field.min;
  const max = field.max;
  const step = field.step;
  const allowed = new Set((field.options ?? []).map((option) => option.value));
  const empty: FieldCheck = required ? failed.required : pass(null);

  /** The value's own rules; `undefined` when it passes them. */
  const checkOwn = (value: unknown): FieldCheck => {
    if (value === undefined || value === null) return empty;
    switch (type) {
      case "text":
      case "textarea":
      case "email":
      case "url":
      case "tel": {
        if (typeof value !== "string") return failed.type;
        const text = value.trim();
        if (text === "") return empty;
        if (type === "email" && !EMAIL.test(text)) return failed.type;
        if (type === "url" && !isWebAddress(text)) return failed.type;
        if (type === "tel" && !isPhone(text)) return failed.type;
        const length =
          minLength === null && maxLength === null ? 0 : codePoints(text);
        if (minLength !== null && length < minLength) {
          return failed.minLength;
        }
        if (maxLength !== null && length > maxLength) {
          return failed.maxLength;
        }
        if (pattern !== null && !pattern.test(text)) {
          return failed.pattern;
        }
        return pass(text);
      }
      case "integer":
      case "number": {
        if (typeof value !== "number" || !Number.isFinite(value)) {
          return failed.type;
        }
        if (type === "integer" && !Number.isSafeInteger(value)) {
          return failed.type;
        }
        if (typeof min === "number" && value < min) return failed.min;
        if (typeof max === "number" && value > max) return failed.max;
        if (
          step !== null &&
          !onStep(value, typeof min === "number" ? min : 0, step)
        ) {
          return failed.step;
        }
        return pass(value);
      }
      case "boolean": {
        if (typeof value !== "boolean") return failed.type;
        if (required && !value) return failed.required;
        return pass(value);
      }
      case "select": {
        if (typeof value !== "string" || !allowed.has(value)) {
          return failed.type;
        }
        return pass(value);
      }
      case "multiselect": {
        if (!isArray(value)) return failed.type;
        const seen = new Set<string>();
        for (const item of value) {
          if (
            typeof item !== "string" ||
            !allowed.has(item) ||
            seen.has(item)
          ) {
            return failed.type;
          }
          seen.add(item);
        }
        if (seen.size === 0) return empty;
        return pass([...seen]);
      }
      case "date": {
        if (typeof value !== "string") return failed.type;
        const text = value.trim();
        if (text === "") return empty;
        if (!isDate(text)) return failed.type;
        if (typeof min === "string" && text < min) return failed.min;
        if (typeof max === "string" && text > max) return failed.max;
        return pass(new Date(`${text}T00:00:00.000Z`));
      }
    }
  };

  if (schema === undefined) return (value) => checkOwn(value);
  const standard = schema["~standard"];
  return (value) => {
    const checked = checkOwn(value);
    if (checked.message !== null || checked.value === null) return checked;
    const result = standard.validate(checked.value);
    if (result instanceof Promise) {
      throw new TypeError(
        `authFields(): the schema of "${field.name}" validated asynchronously; better-auth runs field validators synchronously, so give a synchronous one`,
      );
    }
    if (result.issues !== undefined) {
      const first = result.issues[0]?.message;
      return first === undefined
        ? failed.type
        : fail({ message: first, keyword: "schema" });
    }
    return pass(result.value);
  };
}
