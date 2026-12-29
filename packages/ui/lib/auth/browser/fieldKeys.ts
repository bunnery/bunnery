/**
 * The words of an app field's rule whose message the app gave a
 * translation key (`authFields()`' `messages: { maxLength: { key } }`): the
 * rule's values, as the server answers them, and the English as an ICU
 * message with those values as arguments, so a translation may use them
 * (`{limit} caractères au plus`). `authUi()` checks a host's messages for
 * these keys against it at start, and the pages format it. Pure and
 * browser-safe: no import, nothing done at load.
 */
import type { AuthField, AuthFieldMessages } from "./description";

/** A rule's values: `{ limit }` for a length or a range, `{ step, base }` for a step. */
export type FieldRuleParams = Readonly<Record<string, string | number>>;

/** A keyed rule's English, as a message the translations are checked against. */
export interface FieldKeyEnglish {
  /** The rule's English message as ICU: each value it names written as its argument, the rest quoted. */
  readonly english: string;
  /** The arguments `english` names, sorted. */
  readonly args: readonly string[];
}

/**
 * The values `rule` names for `field`, as the server's answer carries them:
 * the limit of a length or a range (a number, or a date as `YYYY-MM-DD`), a
 * step and the value it counts from (`min`, else `0`), nothing otherwise.
 */
export function fieldRuleParams(
  field: AuthField,
  rule: keyof AuthFieldMessages,
): FieldRuleParams | undefined {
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

/** Quotes literal text for an ICU message, as @bunnery/i18n's parser reads it back. */
export function quote(text: string): string {
  let out = "";
  for (const char of text) {
    if (char === "'") out += "''";
    else if (char === "{" || char === "}" || char === "<" || char === ">") {
      out += `'${char}'`;
    } else out += char;
  }
  return out;
}

/** Escapes `text` for use inside a regular expression. */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * `field`'s English for `rule` as an ICU message: each of the rule's values
 * that the English names exactly once, as a whole token (`80` in `Use 80
 * characters or fewer.`), becomes its argument (`{limit}`), and the rest
 * is quoted, so the message formats back to the English with the values.
 * A value the English does not name, or names twice, stays text: a
 * translation may then not use it.
 */
export function fieldKeyEnglish(
  field: AuthField,
  rule: keyof AuthFieldMessages,
): FieldKeyEnglish {
  return messageTemplate(field.messages[rule], fieldRuleParams(field, rule));
}

/**
 * `message` as an ICU message with `params` as its arguments, as
 * {@link fieldKeyEnglish} makes it: what a wrong field the server answers
 * (its `message` and `params`) is worded from.
 */
export function messageTemplate(
  message: string,
  params: FieldRuleParams | undefined,
): FieldKeyEnglish {
  /** Each argument's place in `message`, by its start. */
  const places: { start: number; end: number; name: string }[] = [];
  for (const [name, value] of Object.entries(params ?? {})) {
    const token = String(value);
    const starts: number[] = [];
    for (const match of message.matchAll(
      new RegExp(`(?<![\\w.-])${escape(token)}(?![\\w-]|\\.\\d)`, "g"),
    )) {
      starts.push(match.index);
    }
    const [start] = starts;
    if (start === undefined || starts.length !== 1) continue;
    const end = start + token.length;
    if (places.some((place) => start < place.end && end > place.start)) {
      continue;
    }
    places.push({ start, end, name });
  }
  places.sort((a, b) => a.start - b.start);
  let english = "";
  let at = 0;
  for (const place of places) {
    english += `${quote(message.slice(at, place.start))}{${place.name}}`;
    at = place.end;
  }
  english += quote(message.slice(at));
  return {
    english,
    args: places.map((place) => place.name).sort(),
  };
}
