/**
 * Layer L8's trap form fields: a field people never see and
 * bots fill in. {@link trapField} renders it; {@link isTrapFilled} checks a
 * submission; an app that finds it filled refuses the submission and calls
 * `security.signal(facts, "trap.filled")`, which scores the client address
 * (weight 10 by default, so the ladder bans it on the first fill).
 *
 * Honeypot routes and canary credentials are evaluated by the engine.
 */
import { isArray } from "@bunnery/common";
import type { JsonValue } from "@bunnery/contract";

/** The default trap field's name: one a form-filling bot fills. */
export const DEFAULT_TRAP_FIELD = "website";

/** A trap field's name: a letter, then letters, digits, `_` and `-`. */
const NAME_RE = /^[a-z][\w-]{0,63}$/i;

/** Options for {@link trapField}. */
export interface TrapFieldOptions {
  /** The field's name. Default {@link DEFAULT_TRAP_FIELD}. */
  readonly name?: string;
  /** The label a screen reader would read, telling a person to leave it empty. Default `"Leave this field empty"`. */
  readonly label?: string;
}

/** A rendered trap field. */
export interface TrapField {
  /** The field's name, for {@link isTrapFilled}. */
  readonly name: string;
  /** The HTML to put inside the form: a text input moved off screen, out of the tab order, with autocomplete off. */
  readonly html: string;
}

/** `text` escaped for an HTML attribute or text. */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * A trap field to render in a form. Throws a `TypeError` for a name outside
 * the grammar (a letter, then up to 63 letters, digits, `_` and `-`).
 *
 * @example
 * ```ts
 * const trap = trapField();
 * const form = `<form method="post">…${trap.html}</form>`;
 * ```
 */
export function trapField(options: TrapFieldOptions = {}): TrapField {
  const name = options.name ?? DEFAULT_TRAP_FIELD;
  if (!NAME_RE.test(name)) {
    throw new TypeError(
      `trapField(): ${JSON.stringify(name)} is not a field name (a letter, then letters, digits, "_" and "-")`,
    );
  }
  const label = escapeHtml(options.label ?? "Leave this field empty");
  return Object.freeze({
    name,
    html: `<div aria-hidden="true" style="position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden"><label>${label}<input type="text" name="${name}" value="" tabindex="-1" autocomplete="off"></label></div>`,
  });
}

/**
 * A form submission as an app holds it: a `FormData` (the global one, or what
 * `await request.formData()` resolves to, which under Bun's types is a
 * different declaration of the same class), a `URLSearchParams`, or a parsed
 * body.
 */
export type TrapSubmission =
  | FormData
  // Bun's types declare two FormData that disagree on values()
  // (oven-sh/bun#51811; bunnery/bunnery#1430): the second member can go once
  // they agree on the users' minimum @types/bun.
  | Awaited<ReturnType<Request["formData"]>>
  | URLSearchParams
  | Readonly<
      Record<
        string,
        JsonValue | Blob | readonly (JsonValue | Blob)[] | undefined
      >
    >;

/**
 * Whether a submission is a `FormData` or a `URLSearchParams`. Both
 * declarations of `FormData` are one class at run time, so `instanceof`
 * recognises either.
 */
function isForm(
  submission: TrapSubmission,
): submission is
  FormData | Awaited<ReturnType<Request["formData"]>> | URLSearchParams {
  return (
    submission instanceof FormData || submission instanceof URLSearchParams
  );
}

/**
 * Whether a submission filled the trap field `name`: a non-empty value
 * (after trimming), in any of the forms an app holds a submission.
 */
export function isTrapFilled(
  submission: TrapSubmission,
  name: string = DEFAULT_TRAP_FIELD,
): boolean {
  const values: readonly (
    JsonValue | Blob | readonly (JsonValue | Blob)[] | undefined
  )[] = isForm(submission) ? submission.getAll(name) : [submission[name]];
  return values.some((value) =>
    typeof value === "string"
      ? value.trim() !== ""
      : isArray(value)
        ? value.some((item) => typeof item === "string" && item.trim() !== "")
        : value !== undefined &&
          value !== null &&
          !(value instanceof Blob && value.size === 0),
  );
}
