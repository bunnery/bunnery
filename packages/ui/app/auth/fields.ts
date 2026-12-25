/**
 * The app's own fields (its `additionalFields`, as `describeAuth()` read
 * them, with `authUi()`'s `fields` presentation on top): which are shown and
 * in what order, their starting values, their checks with the server's own
 * rules (`checkField`), and the body they send.
 */
import type { AuthUiConfig } from "../../lib/auth/browser/config";
import type {
  AuthField,
  AuthFieldValue,
} from "../../lib/auth/browser/description";
import { checkField } from "../../lib/auth/browser/checkField";

/** A field as the page shows it: the description's, with the app's presentation. */
export interface ShownField extends AuthField {
  /** The placeholder shown: the app's, else an example from the type. */
  readonly shownPlaceholder: string;
}

/** Examples by type, for a field that names no placeholder. */
const EXAMPLES: Readonly<Record<string, string>> = {
  text: "e.g. Example Ltd",
  textarea: "e.g. A few words",
  email: "e.g. you@example.com",
  url: "e.g. https://example.com",
  tel: "e.g. +44 20 7946 0958",
  integer: "e.g. 42",
  number: "e.g. 4.5",
  date: "e.g. 1990-12-10",
};

/** The fields `place` shows (sign-up, or the profile), ordered and presented as the app set. */
export function shownFields(
  config: AuthUiConfig,
  fields: readonly AuthField[],
): ShownField[] {
  const shown: { field: ShownField; order: number; index: number }[] = [];
  fields.forEach((field, index) => {
    const look = config.fields[field.name];
    if (look?.hidden === true && !field.required) return;
    const merged: ShownField = {
      ...field,
      label: look?.label ?? field.label,
      help: look?.help ?? field.help,
      placeholder: look?.placeholder ?? field.placeholder,
      shownPlaceholder:
        look?.placeholder ?? field.placeholder ?? EXAMPLES[field.type] ?? "",
    };
    shown.push({ field: merged, order: look?.order ?? index, index });
  });
  shown.sort((a, b) => a.order - b.order || a.index - b.index);
  return shown.map(({ field }) => field);
}

/** The starting values of `fields`: each default, or nothing. */
export function initialValues(
  fields: readonly AuthField[],
): Record<string, AuthFieldValue | undefined> {
  const values: Record<string, AuthFieldValue | undefined> = {};
  for (const field of fields) {
    values[field.name] =
      field.defaultValue ?? (field.type === "boolean" ? false : undefined);
  }
  return values;
}

/** Each field's problem, by name, for `values`; empty when all pass. */
export function checkFields(
  fields: readonly AuthField[],
  values: Readonly<Record<string, AuthFieldValue | undefined>>,
): Record<string, string> {
  const wrong: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.name];
    const text = typeof value === "string" ? value.trim() : value;
    const problem = checkField(field, text === "" ? undefined : text);
    if (problem !== null) wrong[field.name] = problem;
  }
  return wrong;
}

/** The values to send: trimmed text, and no key for an empty optional field. */
export function fieldBody(
  fields: readonly AuthField[],
  values: Readonly<Record<string, AuthFieldValue | undefined>>,
): Record<string, AuthFieldValue> {
  const body: Record<string, AuthFieldValue> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (value === undefined) continue;
    if (typeof value === "string") {
      const text = value.trim();
      if (text !== "") body[field.name] = text;
    } else {
      body[field.name] = value;
    }
  }
  return body;
}
