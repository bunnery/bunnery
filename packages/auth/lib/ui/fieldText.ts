/**
 * The words of a field: the label made from its name, the example its type
 * gives, and the default message of each rule. Shared by `describeAuth()`
 * (fields declared the plain way) and `authFields()` (fields declared with
 * their presentation), so the two word a rule alike.
 */
import type { AuthUiField } from "./types";

/** A field's type, as {@link AuthUiField} names it. */
export type FieldType = AuthUiField["type"];

/** A field's messages, as {@link AuthUiField} carries them. */
export type FieldMessages = AuthUiField["messages"];

/** The types whose value is a string the person types. */
export const TEXT_TYPES: ReadonlySet<FieldType> = new Set([
  "text",
  "textarea",
  "email",
  "url",
  "tel",
]);

/** `companyName` → `Company name`, `phone_number` → `Phone number`. */
export function labelFromName(name: string): string {
  const words = name
    .replaceAll(/[_-]+/g, " ")
    .replaceAll(/([a-z\d])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}

/** The example a type gives on its own, or `null` (a plain text has none). */
export function placeholderForType(
  type: FieldType,
  min: number | string | null,
): string | null {
  switch (type) {
    case "email":
      return "you@example.com";
    case "url":
      return "https://example.com";
    case "tel":
      return "+44 20 7946 0000";
    case "integer":
    case "number":
      return typeof min === "number" ? String(min) : null;
    case "date":
      return "2026-01-31";
    default:
      return null;
  }
}

/** What each type's value must look like, said as how to fix it. */
const TYPE_MESSAGES: Readonly<Record<FieldType, string>> = {
  text: "Enter text.",
  textarea: "Enter text.",
  email: "Enter an e-mail address, like you@example.com.",
  url: "Enter a web address starting with https:// or http://.",
  tel: "Enter a phone number: digits, spaces and an optional + at the start.",
  integer: "Enter a whole number.",
  number: "Enter a number.",
  boolean: "Choose yes or no.",
  select: "Choose one of the options.",
  multiselect: "Choose from the options.",
  date: "Enter a date as YYYY-MM-DD.",
};

/** `1 character`, `3 characters`. */
function characters(count: number): string {
  return count === 1 ? "1 character" : `${count} characters`;
}

/** The limits a message names. */
export interface MessageLimits {
  /** The fewest characters. */
  readonly minLength: number | null;
  /** The most characters. */
  readonly maxLength: number | null;
  /** The smallest number or earliest date. */
  readonly min: number | string | null;
  /** The largest number or latest date. */
  readonly max: number | string | null;
  /** A number's step. */
  readonly step: number | null;
}

/**
 * The default message of every rule, for a field of `type` called `label`
 * with these limits. An app's own messages replace them one by one.
 */
export function defaultMessages(
  type: FieldType,
  label: string,
  limits: MessageLimits,
): FieldMessages {
  const date = type === "date";
  return {
    required:
      type === "boolean"
        ? "Check this box to continue."
        : type === "select" || type === "multiselect"
          ? `Choose ${label.toLowerCase()}.`
          : `${label} is required.`,
    type: TYPE_MESSAGES[type],
    minLength:
      limits.minLength === null
        ? ""
        : `Use at least ${characters(limits.minLength)}.`,
    maxLength:
      limits.maxLength === null
        ? ""
        : `Use ${characters(limits.maxLength)} or fewer.`,
    pattern: "This doesn't match the format asked for.",
    min:
      limits.min === null
        ? ""
        : date
          ? `Choose ${limits.min} or later.`
          : `Use ${limits.min} or more.`,
    max:
      limits.max === null
        ? ""
        : date
          ? `Choose ${limits.max} or earlier.`
          : `Use ${limits.max} or less.`,
    step: limits.step === null ? "" : `Use a multiple of ${limits.step}.`,
    unique: "Someone already uses this. Choose another.",
  };
}
