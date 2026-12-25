/**
 * The types of `@bunnery/nest/i18n`.
 */
import type { I18n } from "@bunnery/i18n";
import type { translateProblems } from "@bunnery/i18n/http";
import type {
  InjectionToken,
  ModuleMetadata,
  OptionalFactoryDependency,
} from "@nestjs/common";

/** What `I18nModule` installs: the instance, and how a request's language is read and its errors translated. */
export interface I18nModuleSettings {
  /** The instance `createI18n()` made, which every request's text comes from. */
  i18n: I18n;
  /**
   * The cookie holding the reader's stored choice of language (`"lang"`),
   * read before the `Accept-Language` header. Default: none, so only the
   * header decides.
   */
  cookie?: string;
  /**
   * A catalogue of error texts by `code`, one of the instance's: each JSON
   * error answer whose `code` is a key of it gets its `title` (or `error`)
   * from that message, and its `detail` from `<code>_detail`, in the
   * request's language. A `defineMessages()` catalogue. Default: error
   * answers are left as they are.
   */
  problems?: Parameters<typeof translateProblems>[1];
}

/** The options of `I18nModule.forRoot()`. */
export interface I18nModuleOptions extends I18nModuleSettings {
  /**
   * Whether the module is global (Nest's `DynamicModule.global`), so
   * `@InjectI18n()` works in every module without importing it. Default
   * `true`.
   */
  global?: boolean;
}

/**
 * `I18nModule.forRootAsync()`'s options: a factory for what `forRoot()`
 * takes, with injection, so the instance can come from the application's
 * own providers.
 */
export interface I18nModuleAsyncOptions extends Pick<
  ModuleMetadata,
  "imports"
> {
  /** Whether the module is global, as in {@link I18nModuleOptions}. Default `true`. */
  readonly global?: boolean;
  /** Providers injected into {@link useFactory}: singletons, as there is one instance. */
  readonly inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Builds the options with whatever {@link inject} resolved, once per application, while Nest builds it. */
  readonly useFactory: (
    ...args: never[]
  ) => I18nModuleSettings | Promise<I18nModuleSettings>;
}
