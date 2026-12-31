/**
 * `I18nModule`: @bunnery/i18n on a Nest application.
 */
import type {
  DynamicModule,
  FactoryProvider,
  NestModule,
  OnModuleInit,
} from "@nestjs/common";
import type {
  I18nModuleAsyncOptions,
  I18nModuleOptions,
  I18nModuleSettings,
} from "./i18n.interface";
import { ConfigError } from "@bunnery/common";
import { Inject, Module, Scope } from "@nestjs/common";
import { HttpAdapterHost, ModuleRef } from "@nestjs/core";
import { I18N } from "./i18n.constants";
import { I18nService } from "./i18n.service";

/** The module's providers around the one that builds `I18nService`. */
function moduleOf(
  service: Pick<
    FactoryProvider<I18nService | Promise<I18nService>>,
    "inject" | "useFactory"
  >,
  global: boolean,
  imports: DynamicModule["imports"] = [],
  built: FactoryProvider[] = [],
): DynamicModule {
  return {
    module: I18nModule,
    global,
    imports,
    providers: [
      ...built,
      { provide: I18nService, ...service },
      {
        provide: I18N,
        useFactory: (built: I18nService) => built.i18n,
        inject: [I18nService],
      },
    ],
    exports: [I18N, I18nService],
  };
}

/**
 * Messages in the reader's language on a Nest application served by
 * @bunnery/nest's `BunHttpAdapter`. The module chooses each request's
 * language from the `cookie` and the `Accept-Language` header, as
 * `i18nMiddleware()` of `@bunnery/i18n/http` does (it is that middleware),
 * which `@Locale()` and `@Text()` hand to a handler; with `problems`, it
 * translates error answers by their `code`, as `translateProblems()` does.
 * `@InjectI18n()` gives the instance to your own code. Global unless
 * `global: false`.
 *
 * @example
 * ```ts
 * @Module({
 *   imports: [I18nModule.forRoot({ i18n, cookie: "lang", problems: PROBLEMS })],
 *   controllers: [BasketController],
 * })
 * export class AppModule {}
 *
 * @Controller("basket")
 * export class BasketController {
 *   @Get()
 *   show(@Text() text: LocaleText) {
 *     return { items: text.t(CHECKOUT.items, { count: 2 }) };
 *   }
 * }
 * ```
 *
 * `forRootAsync()` takes the options from the application's own providers.
 *
 * @throws ConfigError (@bunnery/common's), while the application is created
 *   or initialised, for an instance `createI18n()` did not make, a bad
 *   option, a `problems` catalogue that is not one of the instance's, and an
 *   application on another adapter.
 */
export class I18nModule implements NestModule, OnModuleInit {
  constructor(
    /** The way to `I18nService` and the adapter. */
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Installs the middleware. Here and not in a constructor: what the app
   * added with `app.use()` runs before it, and no controller's route is
   * registered yet, so every route sees the request's language.
   */
  configure(): void {
    if (!this.#isStatic()) return;
    const host = this.moduleRef.get(HttpAdapterHost, { strict: false });
    this.moduleRef.get(I18nService).mount(host.httpAdapter);
  }

  /**
   * Refuses a `forRootAsync()` that injects a request-scoped provider: Nest
   * would build the instance's middleware on each request, after the routes
   * that need it.
   */
  onModuleInit(): void {
    if (!this.#isStatic())
      throw new ConfigError(
        "I18nModule.forRootAsync(): inject lists a request-scoped provider (or one that depends on one), so there is no instance while the application starts; inject singletons",
      );
  }

  /** Whether there is one `I18nService` for the application. */
  #isStatic(): boolean {
    return this.moduleRef.introspect(I18nService).scope === Scope.DEFAULT;
  }

  /** The module with its options given now. */
  static forRoot(options: I18nModuleOptions): DynamicModule {
    return moduleOf(
      { useFactory: () => new I18nService(options) },
      options?.global !== false,
    );
  }

  /**
   * The module with its options built by a factory, with injection, while
   * Nest builds the application.
   *
   * @example
   * ```ts
   * I18nModule.forRootAsync({
   *   imports: [ConfigModule],
   *   inject: [ConfigService],
   *   useFactory: (config: ConfigService) => ({
   *     i18n,
   *     cookie: config.get<string>("LANGUAGE_COOKIE"),
   *   }),
   * })
   * ```
   */
  static forRootAsync(options: I18nModuleAsyncOptions): DynamicModule {
    // The app's factory is a provider of its own, with its injections, and
    // the service is built from what it answered.
    const built = Symbol("I18N_MODULE_SETTINGS");
    return moduleOf(
      {
        useFactory: (settings: I18nModuleSettings) =>
          new I18nService(settings, "I18nModule.forRootAsync()"),
        inject: [built],
      },
      options.global !== false,
      options.imports,
      [
        {
          provide: built,
          useFactory: options.useFactory,
          inject: [...(options.inject ?? [])],
        },
      ],
    );
  }
}

// `@Module()` and `@Inject()` by call: Bun reads the decorator options from the
// working directory's tsconfig (oven-sh/bun#28605), and the call behaves the
// same under either decorator semantics.
Inject(ModuleRef)(I18nModule, undefined, 0);
Module({})(I18nModule);
