/**
 * `I18nService`: what `I18nModule` installs on the adapter. Provided by the
 * module; not exported from the entry.
 */
import type {
  BunRequest,
  BunRouter,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { I18n, LocaleText } from "@bunnery/i18n";
import type { I18nRequest } from "@bunnery/i18n/http";
import type { AbstractHttpAdapter } from "@nestjs/core";
import type { I18nModuleSettings } from "./i18n.interface";
import { ConfigError } from "@bunnery/common";
import { readError } from "@bunnery/common/contract";
import { i18nMiddleware, translateProblems } from "@bunnery/i18n/http";
import { BunHttpAdapter } from "../BunHttpAdapter";

/**
 * The module's instance and the middleware it installs: `i18nMiddleware()`,
 * then `translateProblems()` when the module has `problems`. Both are built
 * here, while Nest builds the application, so a wrong option stops it
 * starting.
 */
export class I18nService {
  /** The instance every request's text comes from. */
  readonly i18n: I18n;
  /** What sets each request's language. */
  readonly #middleware: RouterMiddlewareHandler;
  /** What translates error answers, with `problems`. */
  readonly #problems: RouterMiddlewareHandler | undefined;
  /** What made it, for error messages. */
  readonly #where: string;

  constructor(
    /** The module's options. */
    options: I18nModuleSettings,
    /** What made it, for error messages. */
    where = "I18nModule.forRoot()",
  ) {
    this.#where = where;
    if (typeof options !== "object" || options === null) {
      throw new ConfigError(`${where}: the options must be an object`);
    }
    this.i18n = options.i18n;
    try {
      this.#middleware = i18nMiddleware(options.i18n, {
        cookie: options.cookie,
      });
      this.#problems =
        options.problems === undefined
          ? undefined
          : translateProblems(options.i18n, options.problems);
    } catch (error) {
      throw new ConfigError(`${where}: ${readError(error).message}`, {
        cause: error,
      });
    }
  }

  /**
   * Puts the middleware on the application's router. Called from the
   * module's `configure()`, so what the app added with `app.use()` runs
   * before it, and every controller's route after it.
   *
   * @throws ConfigError when the application is not served by @bunnery/nest's `BunHttpAdapter`.
   */
  mount(adapter: AbstractHttpAdapter | undefined): void {
    if (!(adapter instanceof BunHttpAdapter)) {
      throw new ConfigError(
        `${this.#where}: the application must be served by @bunnery/nest's BunHttpAdapter`,
        { adapter: adapter?.constructor?.name ?? typeof adapter },
      );
    }
    const router = adapter.getInstance<BunRouter>();
    router.use(this.#middleware);
    if (this.#problems !== undefined) router.use(this.#problems);
  }
}

/** The request's language, set by the module's middleware. @throws A `TypeError` when it has none. */
export function localeOf(req: BunRequest, where: string): string {
  const view: I18nRequest = req;
  const locale = view.locale;
  if (typeof locale !== "string") throw missing(where);
  return locale;
}

/** The request's text, set by the module's middleware. @throws A `TypeError` when it has none. */
export function textOf(req: BunRequest, where: string): LocaleText {
  const view: I18nRequest = req;
  const text = view.text;
  if (text === undefined) throw missing(where);
  return text;
}

/** The refusal of a decorator on a request the middleware did not see. */
function missing(where: string): TypeError {
  return new TypeError(
    `${where}: the request has no language: import I18nModule.forRoot() in the application, served by @bunnery/nest's BunHttpAdapter`,
  );
}
