/**
 * `@bunnery/ui/auth/browser`: the sign-in pages' browser-safe contract,
 * imported by both `authUi()` and the pages. The configuration a page reads
 * (`AuthUiConfig`, `isAuthUiDescription`), where a page may send the browser
 * next (`safeReturnTo`), and the check of the app's own fields
 * (`checkField`), which applies the server's rules in the server's order.
 * No runtime import, nothing done at load.
 */
export { isAuthUiDescription } from "./config";
export type { AuthUiConfig } from "./config";
export { checkField } from "./checkField";
export { safeReturnTo } from "./returnTo";
