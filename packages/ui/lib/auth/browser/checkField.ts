/**
 * `checkField(field, value)`: the sign-in pages' check of one of the app's
 * own fields, with the rules the description carries, in the order the
 * server's validator applies them, answering the same message. Pure and
 * browser-safe: no import, nothing done at load.
 */
import type { AuthField, AuthFieldMessages } from "./description";

/** `YYYY-MM-DD`. */
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** An e-mail address: something, `@`, a domain with a dot, no spaces. */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/** A phone number: an optional `+`, then digits, spaces, `-`, `.` and brackets. */
const TEL = /^\+?[\d\s().-]+$/;

/** The text types, whose value is a string. */
const TEXT = new Set(["text", "textarea", "email", "url", "tel"]);

/** Each pattern compiled once, on first use. */
const patterns = new Map<string, RegExp>();

/** How many code points `text` has (what a person counts as characters). */
function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

/** Whether `text` is a real calendar date as `YYYY-MM-DD`. */
function isDate(text: string): boolean {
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
    return new URL(text).hostname !== "";
  } catch {
    return false;
  }
}

/** Whether `text` reads as a phone number (4 to 20 digits). */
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

/** `source` compiled with the `u` flag, once; `null` when it does not compile. */
function patternOf(source: string): RegExp | null {
  let compiled = patterns.get(source);
  if (compiled === undefined) {
    try {
      compiled = new RegExp(source, "u");
    } catch {
      return null;
    }
    patterns.set(source, compiled);
  }
  return compiled;
}

/**
 * Checks `value` against `field`'s rules: the type and its format, the
 * options, the lengths, the pattern, the range and the step, in that order,
 * as the server does. Returns the message of the first rule broken, or
 * `null` when the value passes.
 *
 * `value` is what the server would receive: a string for the text types and
 * a date (`YYYY-MM-DD`), a number, a boolean, a string array for a
 * `multiselect`, and `undefined` or `null` for nothing entered. A text is
 * trimmed before its rules, as the server stores it trimmed.
 *
 * A field the server does not enforce (`enforced: false`) is checked only for
 * its type and for being required, so the page never refuses what the API
 * accepts.
 */
export function checkField(field: AuthField, value: unknown): string | null {
  const rule = checkRules(field, value);
  return rule === null ? null : field.messages[rule];
}

/**
 * The first rule of `field` that `value` breaks, in {@link checkField}'s
 * order, or `null` when it passes: what a page words in its reader's
 * language when the app named a key for the rule.
 */
export function checkRules(
  field: AuthField,
  value: unknown,
): keyof AuthFieldMessages | null {
  const empty = field.required ? "required" : null;
  const rules = field.enforced;
  if (value === undefined || value === null) return empty;
  const { type } = field;
  if (TEXT.has(type)) {
    if (typeof value !== "string") return "type";
    const text = value.trim();
    if (text === "") return empty;
    if (!rules) return null;
    if (type === "email" && !EMAIL.test(text)) return "type";
    if (type === "url" && !isWebAddress(text)) return "type";
    if (type === "tel" && !isPhone(text)) return "type";
    if (field.minLength !== null || field.maxLength !== null) {
      const length = codePoints(text);
      if (field.minLength !== null && length < field.minLength) {
        return "minLength";
      }
      if (field.maxLength !== null && length > field.maxLength) {
        return "maxLength";
      }
    }
    if (
      field.pattern !== null &&
      patternOf(field.pattern)?.test(text) === false
    ) {
      return "pattern";
    }
    return null;
  }
  switch (type) {
    case "integer":
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return "type";
      }
      if (type === "integer" && !Number.isSafeInteger(value)) {
        return "type";
      }
      if (!rules) return null;
      const { min, max, step } = field;
      if (typeof min === "number" && value < min) return "min";
      if (typeof max === "number" && value > max) return "max";
      if (
        step !== null &&
        !onStep(value, typeof min === "number" ? min : 0, step)
      ) {
        return "step";
      }
      return null;
    }
    case "boolean": {
      if (typeof value !== "boolean") return "type";
      if (field.required && !value) return "required";
      return null;
    }
    case "select": {
      if (typeof value !== "string") return "type";
      if (!rules) return value === "" ? empty : null;
      if (!(field.options ?? []).some((option) => option.value === value)) {
        return "type";
      }
      return null;
    }
    case "multiselect": {
      if (!Array.isArray(value)) return "type";
      const seen = new Set<string>();
      for (const item of value) {
        if (typeof item !== "string" || seen.has(item)) return "type";
        if (
          rules &&
          !(field.options ?? []).some((option) => option.value === item)
        ) {
          return "type";
        }
        seen.add(item);
      }
      return seen.size === 0 ? empty : null;
    }
    case "date": {
      if (typeof value !== "string") return "type";
      const text = value.trim();
      if (text === "") return empty;
      if (!isDate(text)) return "type";
      if (!rules) return null;
      const { min, max } = field;
      if (typeof min === "string" && text < min) return "min";
      if (typeof max === "string" && text > max) return "max";
      return null;
    }
    default:
      return "type";
  }
}
