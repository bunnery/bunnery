import type { UiFormats } from "../../lib/kit/browser/i18n/formats.ts";
import { createFormats } from "../../lib/kit/browser/i18n/formats.ts";

/**
 * The kit's formatters in the browser's locale, made on the first call
 * (nothing runs at load). For code that formats outside a screen's
 * `useFormat()`: a screen formats with the locale it shows instead.
 */
let made: UiFormats | undefined;

/** The kit's formatters in the browser's locale, made on the first call. */
export function browserFormats(): UiFormats {
  made ??= createFormats(new Intl.NumberFormat().resolvedOptions().locale);
  return made;
}

/** Formats a count, e.g. `12,345`: rounded to a whole number, half away from zero. */
export function formatNumber(value: number): string {
  return browserFormats().number(
    value < 0 ? -Math.round(-value) : Math.round(value),
  );
}

/**
 * Formats a size in bytes in the browser's locale, in binary units: `0 B`,
 * `912 B`, `1.5 KiB`, `412.3 MiB`, `2.0 GiB` — whole bytes below a
 * kilobyte, then one decimal in the largest unit that fits.
 *
 * **A missing size is not `0 B`.** `undefined`, `null` and anything not a
 * finite, non-negative number (an older worker reports no memory at all) give
 * `fallback` rather than a figure that was never measured.
 */
export function formatBytes(
  value: number | null | undefined,
  fallback = "—",
): string {
  return browserFormats().bytes(value, fallback);
}

/** What {@link displayText} shows for a value that is not text. */
export const INVALID_TEXT = "(invalid)";

/**
 * A field the API types as a string, made safe to render as text: a string
 * as-is, a number or boolean stringified, anything else (an object, which
 * React would refuse to render as a child, `null`, `undefined`)
 * {@link INVALID_TEXT}. For names drawn from list responses the app does
 * not shape-check.
 */
export function displayText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return INVALID_TEXT;
}
