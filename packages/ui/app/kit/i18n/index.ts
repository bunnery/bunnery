/**
 * The kit's message layer for a UI's app: `defineMessages` beside each
 * screen, the `I18nProvider` above them, and `useText`, `useFormat` and
 * `getText` in them. Nothing runs at load.
 */
export type { MessageCatalogue } from "./define";
export { defineMessages } from "./define";
export type {
  I18nValue,
  LocaleController,
  LocaleLoaders,
  Text,
} from "./context";
export {
  createLocaleController,
  getText,
  useFormat,
  useI18n,
  useText,
} from "./context";
export type { I18nProviderProps } from "./provider";
export { I18nProvider } from "./provider";
