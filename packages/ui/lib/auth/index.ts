/**
 * `@bunnery/ui/auth`: sign-in pages for an app's own better-auth instance.
 * `authUi({ auth })` serves them beside `mountAuth`, showing only what the
 * instance serves; `authUiLinks()` builds their addresses for e-mails and
 * better-auth's options. Bun only; `@bunnery/auth` and `better-auth` are
 * optional peers this entry alone needs.
 */
export { authUi } from "./authUi";
export { authUiLinks } from "./browser/links";
export type { AuthUi, AuthUiOptions } from "./types";
