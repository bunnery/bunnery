/**
 * `@bunnery/i18n/react`: an instance's text in a React 19 tree.
 * `I18nProvider` gives a locale's text to the tree below it; `useText`,
 * `useFormat` and `useLocale` read it. Browser-safe; needs `react`.
 */
export { useFormat, useLocale, useText } from "./context";
export { I18nProvider } from "./provider";
