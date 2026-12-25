/**
 * `@bunnery/i18n/http`: languages on a `@bunnery/common` (or
 * `@bunnery/nest`) server. `i18nMiddleware()` puts each request's language
 * and text on it, `i18nRoutes()` serves each language's messages to a
 * page, and `translateProblems()` translates error answers by their code.
 * Server only; its types need `@bunnery/common`.
 */
export type { I18nRequest } from "./middleware";
export { i18nMiddleware } from "./middleware";
export { translateProblems } from "./problems";
export { i18nRoutes } from "./routes";
