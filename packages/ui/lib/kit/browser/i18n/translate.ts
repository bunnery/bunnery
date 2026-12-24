/**
 * The kit's translator: @bunnery/i18n's formatter for one locale,
 * re-exported where the kit imports it, its warnings named for the UIs.
 */
import type {
  Translator,
  TranslatorOptions,
} from "@bunnery/i18n/lib/core/formatter";
import { createTranslator as createFormatter } from "@bunnery/i18n/lib/core/formatter";

export type {
  MessageLayer,
  RichRenderer,
  Translator,
  TranslatorOptions,
} from "@bunnery/i18n/lib/core/formatter";
export {
  ISOLATE_END,
  ISOLATE_START,
  parsed,
  translationProblem,
} from "@bunnery/i18n/lib/core/formatter";

/** A translator for one locale, whose warnings begin `@bunnery/ui:`. */
export function createTranslator(options: TranslatorOptions): Translator {
  return createFormatter({ name: "@bunnery/ui", ...options });
}
