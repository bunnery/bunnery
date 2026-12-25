import { getText } from "../kit/i18n/context";
import { defineMessages } from "../kit/i18n/define";

/** The docs viewer's own number format. */
const FORMAT_TEXT = defineMessages("docs.format", {
  /** A count, in the language's digits and grouping (`12,345`); usually left as it is. */
  number: "{value, number}",
});

/** The number format, in the locale shown. */
const text = getText(FORMAT_TEXT);

/** Formats a count in the locale shown, e.g. `12,345`. */
export function formatNumber(value: number): string {
  return text("number", { value: Math.round(value) });
}
