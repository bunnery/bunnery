/**
 * The ICU MessageFormat parser: @bunnery/i18n's, re-exported where the kit
 * imports it.
 */
export type {
  MessagePart,
  MessageShape,
  PartKind,
} from "@bunnery/i18n/lib/core/parse";
export {
  DATE_STYLES,
  NUMBER_STYLES,
  PART,
  messageShape,
  parseMessage,
  printMessage,
} from "@bunnery/i18n/lib/core/parse";
