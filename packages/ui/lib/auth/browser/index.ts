/**
 * `@bunnery/ui/auth/browser`: the sign-in pages' browser-safe contract,
 * imported by both `authUi()` and the pages. The configuration a page reads
 * (`AuthUiConfig`, `isAuthUiDescription`), where a page may send the browser
 * next (`safeReturnTo`), and the check of the app's own fields
 * (`checkField`), which applies the server's rules in the server's order.
 * Its text's keys (`AuthUiMessageKey`, `AuthUiText`) and `checkMessages`,
 * which checks a host's messages as `authUi()` does. Nothing done at load.
 */
export { isAuthUiDescription } from "./config";
export type { AuthUiCaptcha, AuthUiCaptchaHosts, AuthUiConfig } from "./config";
export { checkField } from "./checkField";
export { safeReturnTo } from "./returnTo";
export type { AuthUiMessageKey, AuthUiText } from "./messages.gen";
export { checkMessages } from "./messages.gen";
export type { UiLocaleOptions, UiMessages } from "../../kit/browser/i18n/types";
