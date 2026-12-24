/**
 * Declaring a screen's text: `defineMessages("jobs.runners", { … })`, its
 * English in ICU MessageFormat, next to the screen that shows it, so a lazy
 * screen's chunk carries its own words: @bunnery/i18n's, re-exported where
 * the screens import it.
 */
export type { MessageCatalogue } from "@bunnery/i18n/lib/core/define";
export { defineMessages } from "@bunnery/i18n/lib/core/define";
