/**
 * The injection token of `@bunnery/nest/i18n`.
 *
 * Kept in its own module, importing nothing, so a provider or a test can
 * name the token without loading the module or `@bunnery/i18n`. It is a
 * registered symbol (`Symbol.for`), so two copies of this package loaded side
 * by side still agree on it.
 */

/** Provides the `createI18n()` instance of `I18nModule`. Inject it with `@InjectI18n()`. */
export const I18N: unique symbol = Symbol.for("@bunnery/nest/i18n:instance");
