/**
 * `EncryptionModule`: @bunnery/encryption on a Nest application.
 */
import type {
  DynamicModule,
  FactoryProvider,
  NestModule,
  OnModuleInit,
} from "@nestjs/common";
import type { NestContainer } from "@nestjs/core";
import type {
  DecryptorSource,
  EncryptionModuleAsyncOptions,
  EncryptionModuleOptions,
  EncryptionModuleSettings,
} from "./encryption.interface";
import { ConfigError } from "@bunnery/common";
import { Inject, Module, Scope } from "@nestjs/common";
import { HttpAdapterHost, ModuleRef, ModulesContainer } from "@nestjs/core";
import { DECRYPTOR, ENCRYPTION_SERVICE } from "./encryption.constants";
import { EncryptionService } from "./encryption.service";

/** The module's providers around the one that builds `EncryptionService`. */
function moduleOf(
  service: Pick<
    FactoryProvider<EncryptionService | Promise<EncryptionService>>,
    "inject" | "useFactory"
  >,
  global: boolean,
  imports: DynamicModule["imports"] = [],
): DynamicModule {
  return {
    module: EncryptionModule,
    global,
    imports,
    providers: [
      { provide: EncryptionService, ...service },
      {
        provide: DECRYPTOR,
        useFactory: (built: EncryptionService) => built.decryptor,
        inject: [EncryptionService],
      },
      { provide: ENCRYPTION_SERVICE, useExisting: EncryptionService },
    ],
    exports: [DECRYPTOR, EncryptionService, ENCRYPTION_SERVICE],
  };
}

/**
 * Encrypted requests and replies, and encrypted gateways, on a Nest application
 * served by @bunnery/nest's adapters. The module makes one decryptor from the
 * private keys, which `@Encrypted()` opens the requests of its routes and the
 * messages of its gateways with, and which `@InjectDecryptor()` hands to your own code for single values. Its
 * other options are the defaults of every `@Encrypted()`. Global unless
 * `global: false`.
 *
 * @example
 * ```ts
 * @Module({
 *   imports: [EncryptionModule.forRoot({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! })],
 *   controllers: [PaymentsController],
 * })
 * export class AppModule {}
 *
 * @Controller("payments")
 * export class PaymentsController {
 *   @Post()
 *   @Encrypted()
 *   pay(@Body() body: PaymentDto) { … }
 * }
 * ```
 *
 * `forRootAsync()` takes the options from the application's own providers.
 *
 * Different keys for a part of the application: give the modules of that part
 * an `EncryptionModule` of their own, each with `global: false`.
 *
 * @throws ConfigError (@bunnery/common's), while the application is created
 *   or initialised, for an invalid key or option, an `@Encrypted()` that covers
 *   neither an HTTP route nor a gateway, gateways that share connections and do
 *   not agree on their encryption, and an application with encrypted routes or
 *   gateways on other adapters.
 */
export class EncryptionModule implements NestModule, OnModuleInit {
  constructor(
    /** The way to `EncryptionService`, for the scope check. */
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Adds the public key route. Here and not in a constructor: what the app
   * added with `app.use()` and `app.enableCors()` runs before it, and no
   * controller with a wildcard route is registered yet.
   */
  configure(): void {
    if (this.#isStatic())
      this.moduleRef.get(EncryptionService).mountPublicKeys();
  }

  /**
   * Refuses a `forRootAsync()` that injects a request-scoped provider: Nest
   * would make a decryptor, and look at every controller, on each request.
   * Then checks the application as Nest has built it. Here and not in
   * {@link configure}, which an application without HTTP does not call, nor a
   * microservice that starts ahead of the application it is connected to.
   */
  onModuleInit(): void {
    if (!this.#isStatic())
      throw new ConfigError(
        "EncryptionModule.forRootAsync(): inject lists a request-scoped provider (or one that depends on one), so there is no decryptor while the application starts; inject singletons",
      );
    this.moduleRef.get(EncryptionService).check(containerOf(this.moduleRef));
  }

  /** Whether there is one `EncryptionService` for the application. */
  #isStatic(): boolean {
    return this.moduleRef.introspect(EncryptionService).scope === Scope.DEFAULT;
  }

  /** The module with its options given now. */
  static forRoot(options: EncryptionModuleOptions): DynamicModule {
    return moduleOf(
      {
        useFactory: (host: HttpAdapterHost, modules: ModulesContainer) =>
          new EncryptionService(options, host, modules),
        inject: [HttpAdapterHost, ModulesContainer],
      },
      options?.global !== false,
    );
  }

  /**
   * The module with its options built by a factory, with injection, while
   * Nest builds the application.
   *
   * @example
   * ```ts
   * EncryptionModule.forRootAsync({
   *   imports: [ConfigModule],
   *   inject: [ConfigService],
   *   useFactory: (config: ConfigService) => ({
   *     keys: config.getOrThrow<string>("ENCRYPTION_PRIVATE_KEYS"),
   *   }),
   * })
   * ```
   */
  static forRootAsync(options: EncryptionModuleAsyncOptions): DynamicModule {
    const build = options.useFactory as (
      ...args: unknown[]
    ) => ReturnType<EncryptionModuleAsyncOptions["useFactory"]>;
    return moduleOf(
      {
        useFactory: async (
          host: HttpAdapterHost,
          modules: ModulesContainer,
          ...args: unknown[]
        ) => {
          const built: DecryptorSource & EncryptionModuleSettings = await build(
            ...args,
          );
          return new EncryptionService(
            built,
            host,
            modules,
            "EncryptionModule.forRootAsync()",
          );
        },
        inject: [HttpAdapterHost, ModulesContainer, ...(options.inject ?? [])],
      },
      options.global !== false,
      options.imports,
    );
  }
}

/** Nest's container, which `ModuleRef` holds for its subclasses. */
function containerOf(moduleRef: ModuleRef): NestContainer {
  return (moduleRef as unknown as { container: NestContainer }).container;
}

// `@Module()` and `@Inject()` by call: Bun reads the decorator options from the
// working directory's tsconfig (oven-sh/bun#28605), and the call behaves the
// same under either decorator semantics.
Inject(ModuleRef)(EncryptionModule, undefined, 0);
Module({})(EncryptionModule);
