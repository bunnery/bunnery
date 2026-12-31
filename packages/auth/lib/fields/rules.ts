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
import type { AuthUiField } from "../ui/types";

/** What a field's own rules store: trimmed text, a number, a boolean, a `Date` for a date, the chosen options, `null` for an empty optional field. */
export type FieldOwnValue = string | number | boolean | Date | string[] | null;

/** What a field's Standard Schema answers for a value that passed: its output, as the schema types it. */
export type FieldSchemaOutput = StandardSchemaV1.InferOutput<StandardSchemaV1>;

/** A checker's answer: the value to store, or the message of the first rule it breaks. */
export interface FieldCheck {
  /** The message of the first broken rule, or `null` when the value passes. */
  readonly message: string | null;
  /** The value to store: what the field's rules (or its schema, when it has one) made of the value; `undefined` on a failed check. */
  readonly value: FieldOwnValue | FieldSchemaOutput | undefined;
}

/** Checks one value of one field, whatever was sent. */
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

/** A failed check with `message`. */
function fail(message: string): FieldCheck {
  return { message, value: undefined };
}

/** A passed check storing `value`. */
function pass<TValue>(value: TValue): FieldCheck {
  return { message: null, value };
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
  const { type, messages } = field;
  const minLength = field.minLength;
  const maxLength = field.maxLength;
  const pattern =
    field.pattern === null ? null : new RegExp(field.pattern, "u");
  const min = field.min;
  const max = field.max;
  const step = field.step;
  const allowed = new Set((field.options ?? []).map((option) => option.value));
  const empty: FieldCheck = required ? fail(messages.required) : pass(null);

  /** The value's own rules; `undefined` when it passes them. */
  const checkOwn = (value: unknown): FieldCheck => {
    if (value === undefined || value === null) return empty;
    switch (type) {
      case "text":
      case "textarea":
      case "email":
      case "url":
      case "tel": {
        if (typeof value !== "string") return fail(messages.type);
        const text = value.trim();
        if (text === "") return empty;
        if (type === "email" && !EMAIL.test(text)) return fail(messages.type);
        if (type === "url" && !isWebAddress(text)) return fail(messages.type);
        if (type === "tel" && !isPhone(text)) return fail(messages.type);
        const length =
          minLength === null && maxLength === null ? 0 : codePoints(text);
        if (minLength !== null && length < minLength) {
          return fail(messages.minLength);
        }
        if (maxLength !== null && length > maxLength) {
          return fail(messages.maxLength);
        }
        if (pattern !== null && !pattern.test(text)) {
          return fail(messages.pattern);
        }
        return pass(text);
      }
      case "integer":
      case "number": {
        if (typeof value !== "number" || !Number.isFinite(value)) {
          return fail(messages.type);
        }
        if (type === "integer" && !Number.isSafeInteger(value)) {
          return fail(messages.type);
        }
        if (typeof min === "number" && value < min) return fail(messages.min);
        if (typeof max === "number" && value > max) return fail(messages.max);
        if (
          step !== null &&
          !onStep(value, typeof min === "number" ? min : 0, step)
        ) {
          return fail(messages.step);
        }
        return pass(value);
      }
      case "boolean": {
        if (typeof value !== "boolean") return fail(messages.type);
        if (required && !value) return fail(messages.required);
        return pass(value);
      }
      case "select": {
        if (typeof value !== "string" || !allowed.has(value)) {
          return fail(messages.type);
        }
        return pass(value);
      }
      case "multiselect": {
        if (!isArray(value)) return fail(messages.type);
        const seen = new Set<string>();
        for (const item of value) {
          if (
            typeof item !== "string" ||
            !allowed.has(item) ||
            seen.has(item)
          ) {
            return fail(messages.type);
          }
          seen.add(item);
        }
        if (seen.size === 0) return empty;
        return pass([...seen]);
      }
      case "date": {
        if (typeof value !== "string") return fail(messages.type);
        const text = value.trim();
        if (text === "") return empty;
        if (!isDate(text)) return fail(messages.type);
        if (typeof min === "string" && text < min) return fail(messages.min);
        if (typeof max === "string" && text > max) return fail(messages.max);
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
      return fail(result.issues[0]?.message ?? messages.type);
    }
    return pass(result.value);
  };
}
