import type { BunRequest, BunResponse, LogValue } from "@bunnery/common";
import type {
  RemoteContext,
  RemoteExecutor,
  RemoteExecutorOptions,
  RemoteExecutorReadiness,
  RemoteJob,
  RemoteJobHandler,
} from "@bunnery/jobs/remote";
import type {
  BeforeApplicationShutdown,
  DynamicModule,
  InjectionToken,
  ModuleMetadata,
  OnApplicationBootstrap,
  OnModuleInit,
  OptionalFactoryDependency,
} from "@nestjs/common";
import type { Wrapper } from "./explorer";
import type { OnDenied, OnInvalid, PipelineContext } from "./pipeline";
import { ConfigError, resolveLogger } from "@bunnery/common";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { Logger, Module, SetMetadata } from "@nestjs/common";
import {
  DiscoveryModule,
  DiscoveryService,
  ExternalContextCreator,
  HttpAdapterHost,
  MetadataScanner,
  ModuleRef,
} from "@nestjs/core";
import { checkHandlerMethod, classOf, handlerInvoker } from "./explorer";
import { REMOTE_HANDLER_METADATA } from "./metadata";
import { assertNoProblems } from "./registry";
import { readMessage } from "./thrown";
import {
  fieldOf,
  isClass,
  isMethod,
  isObjectLike,
  isOptionalObject,
  isString,
  methodOf,
  readMetadata,
} from "../reflection";

/** What {@link RemoteHandler} takes. */
export interface RemoteHandlerOptions {
  /** See `ProcessorOptions.enhancers`. */
  enhancers?: boolean;
  /** See `ProcessorOptions.onDenied`. */
  onDenied?: OnDenied;
  /** See `ProcessorOptions.onInvalid`. */
  onInvalid?: OnInvalid;
}

/** What {@link RemoteHandler} recorded on a method. */
interface RemoteHandlerMetadata {
  /** The job name. */
  readonly name: string;
  /** The options as given. */
  readonly options: RemoteHandlerOptions | undefined;
}

/**
 * Runs a job on a remote executor from a method of any provider, through the Nest
 * pipeline, under the `"bun-jobs"` context type. `BunRemoteExecutorModule` collects these
 * into `handlers`. `"*"` runs any name with no handler of its own.
 *
 * The job and the context are the executor's own, reduced from a worker's: `@CurrentJob()`
 * gives a `RemoteJob`, with `log` and `updateProgress` and nothing that needs a driver, so
 * `isBunJob()` is false for it. The other parameter decorators read as they do on a worker.
 *
 * @param name The job name.
 * @param options See {@link RemoteHandlerOptions}.
 */
export function RemoteHandler(
  name: string,
  options?: RemoteHandlerOptions,
): MethodDecorator {
  const recorded: RemoteHandlerMetadata = { name, options };
  return SetMetadata(REMOTE_HANDLER_METADATA, recorded);
}

/**
 * What {@link BunRemoteExecutorModule.forRoot} accepts: `createRemoteExecutor()`'s options,
 * with `handlers` coming from `@RemoteHandler`, and where to mount.
 */
export interface BunRemoteExecutorModuleOptions extends Omit<
  RemoteExecutorOptions,
  "handlers" | "target"
> {
  /**
   * Where to mount it on the adapter, as a prefix: the protocol at `path`, and `path/healthz`
   * and `path/readyz`. Below Nest's router, so guards and the global prefix do not apply to
   * the route: the signature is its authentication, and `@UseGuards` applies to each handler.
   * Omit it to mount nothing and serve the executor yourself, from
   * `BunRemoteExecutorHost.executor()` (`serveHttp()` on a port of its own, or `Bun.serve`):
   * then the application needs no HTTP adapter, and `NestFactory.createApplicationContext()`
   * hosts it too.
   */
  path?: string;
  /**
   * Drain the executor when the application shuts down, before the server stops:
   * `app.close()`, or a signal with `enableShutdownHooks()`. From then on a new attempt is
   * answered `DRAINING`, so its worker keeps the job and sends it to another executor, and
   * `/readyz` answers `503`; what runs finishes, for at most `graceMs` (default 30 s), and
   * every session is closed. `true` drains with the default grace. Default `false`: the
   * executor stops with the application, and an attempt running then is lost to it.
   */
  drainOnShutdown?: boolean | { graceMs?: number };
}

/** What {@link BunRemoteExecutorModule.forRootAsync} accepts. */
export interface BunRemoteExecutorModuleAsyncOptions extends Pick<
  ModuleMetadata,
  "imports"
> {
  /** Providers injected into {@link useFactory}. */
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Builds the options, with whatever {@link inject} resolved. */
  useFactory: (
    ...args: never[]
  ) => BunRemoteExecutorModuleOptions | Promise<BunRemoteExecutorModuleOptions>;
}

/** The provider of the module's options. Never leaves the module. */
const EXECUTOR_OPTIONS = Symbol("BUN_REMOTE_EXECUTOR_OPTIONS");

/** The adapter methods the mount uses, read structurally. */
/** Whether `value` is an adapter with a `use()` to mount on. */
function isMountAdapter(value: unknown): value is MountAdapter {
  return isObjectLike(value) && fieldOf(value, "use", isMethod);
}

/** Whether `value` is what `@RemoteHandler()` stores. */
function isRemoteHandlerMetadata(
  value: unknown,
): value is RemoteHandlerMetadata {
  return (
    isObjectLike(value) &&
    fieldOf(value, "name", isString) &&
    fieldOf(value, "options", isOptionalObject)
  );
}

interface MountAdapter {
  use: (
    path: string,
    handler: (
      req: BunRequest,
      res: BunResponse,
      next: () => void,
    ) => Promise<void>,
  ) => LogValue;
}

/**
 * The request the executor verifies, with the exact bytes received. The adapter has usually
 * read the body by the time a route runs, since it reads it before the pipeline unless told
 * otherwise, and @bunnery/common keeps those bytes. Bun gives a copy of a read `Request` an empty
 * body (oven-sh/bun#44307), so a request is rebuilt from them rather than copied.
 */
function unreadRequest(req: BunRequest): Request {
  const request = req.request;
  if (!request.bodyUsed) {
    return request;
  }
  const bytes = req.buffer;
  if (bytes === undefined) {
    throw new ConfigError(
      "BunRemoteExecutorModule: the adapter read this request's body and kept no bytes (retainBuffer: false), and a signature covers the exact bytes. Leave retainBuffer on, or set parseBody: false on the adapter",
    );
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: bytes,
  });
}

/** The grace `drainOnShutdown` asks for: `undefined` for the executor's default, `null` for none. */
function shutdownGrace(
  value: BunRemoteExecutorModuleOptions["drainOnShutdown"],
): { graceMs?: number } | null {
  if (value === undefined || value === false) {
    return null;
  }
  if (value === true) {
    return {};
  }
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== "graceMs") ||
    (value.graceMs !== undefined &&
      (!Number.isSafeInteger(value.graceMs) || value.graceMs < 0))
  ) {
    throw new ConfigError(
      "BunRemoteExecutorModule: drainOnShutdown must be true, false or { graceMs? }, with graceMs a whole number of ms from 0",
    );
  }
  return value.graceMs === undefined ? {} : { graceMs: value.graceMs };
}

/**
 * Mounts the executor at `onModuleInit` (when `path` is given), builds its handlers at
 * bootstrap, and drains it at shutdown when `drainOnShutdown` says so. Inject it for
 * {@link executor}, {@link readiness} and {@link drain}.
 */
export class BunRemoteExecutorHost
  implements OnModuleInit, OnApplicationBootstrap, BeforeApplicationShutdown
{
  /** Where the host reports what it cannot report by failing. */
  readonly #logger = new Logger("BunRemoteExecutorModule");
  /** The executor, once bootstrap has built its handlers. */
  #executor: RemoteExecutor | undefined;

  constructor(
    /** The module's options. */
    private readonly options: BunRemoteExecutorModuleOptions,
    /** Where the adapter is. */
    private readonly adapterHost: HttpAdapterHost,
    /** Finds the handlers. */
    private readonly discovery: DiscoveryService,
    /** Builds each handler's pipeline. */
    private readonly ecc: ExternalContextCreator,
    /** Resolves a request-scoped handler per job. */
    private readonly moduleRef: ModuleRef,
  ) {
    this.#shutdown = shutdownGrace(options.drainOnShutdown);
  }

  /** What `drainOnShutdown` asks for, checked when the module is built. */
  readonly #shutdown: { graceMs?: number } | null;

  /**
   * Whether the executor takes new work now, as `executor.readiness()` and `/readyz` say:
   * `{ ready, reason?, capacity }`. Throws a `ConfigError` before the application has
   * bootstrapped, when the executor does not exist yet.
   */
  async readiness(): Promise<RemoteExecutorReadiness> {
    return await this.#built("readiness").readiness();
  }

  /**
   * The executor the module built from the `@RemoteHandler` methods: a fetch handler, for
   * `serveHttp()` from `@bunnery/jobs/remote/serve` or `Bun.serve({ fetch })`, with its
   * `readiness()` and `drain()`. The same one the mount at `path` serves, when there is one,
   * and the one `drainOnShutdown` drains. Throws a `ConfigError` before the application has
   * bootstrapped, when the executor does not exist yet.
   */
  executor(): RemoteExecutor {
    return this.#built("executor");
  }

  /**
   * Stops taking work, waits for what runs (at most `graceMs`, default 30 s), then closes
   * every session: `executor.drain()`. Call it from your own shutdown path, or set
   * `drainOnShutdown`. Throws a `ConfigError` before the application has bootstrapped.
   *
   * @param options `graceMs`: how long to wait for running attempts, in ms.
   */
  async drain(options?: { graceMs?: number }): Promise<void> {
    await this.#built("drain").drain(options);
  }

  /** Drains first when `drainOnShutdown` is set: before the server stops listening. */
  async beforeApplicationShutdown(): Promise<void> {
    if (this.#shutdown !== null && this.#executor !== undefined) {
      await this.#executor.drain(this.#shutdown);
    }
  }

  /** The executor, or a `ConfigError` naming the call made too early. */
  #built(call: string): RemoteExecutor {
    if (this.#executor === undefined) {
      throw new ConfigError(
        `BunRemoteExecutorHost.${call}() needs the application to have bootstrapped: the executor is built then`,
      );
    }
    return this.#executor;
  }

  /**
   * Mounts the route ahead of the host's catch-alls, as `BunJobsApiModule` does. Without a
   * `path` it mounts nothing, and needs no adapter.
   */
  onModuleInit(): void {
    const path = this.options.path;
    if (path === undefined) {
      return;
    }
    const adapter: LogValue = this.adapterHost?.httpAdapter;
    if (!isMountAdapter(adapter)) {
      throw new ConfigError(
        `BunRemoteExecutorModule needs an HTTP adapter to mount on at path "${path}". Create the application with NestFactory.create(AppModule, new BunHttpAdapter()), or leave path out and serve BunRemoteExecutorHost.executor() yourself`,
      );
    }
    adapter.use(path, async (req, res) => {
      if (this.#executor === undefined) {
        await res.status(503).end();
        return;
      }
      let request: Request;
      try {
        request = unreadRequest(req);
      } catch (error) {
        this.#logger.error(readMessage(error));
        await res.status(500).end();
        return;
      }
      await res.send(await this.#executor(request));
    });
  }

  /** Builds the handlers: the global enhancers exist by now. */
  onApplicationBootstrap(): void {
    const problems: string[] = [];
    const handlers: Record<string, RemoteJobHandler> = {};
    const labels = new Map<string, string>();
    const seen = new Set<object>();
    const scanner = new MetadataScanner();
    const providers: readonly Wrapper[] = this.discovery.getProviders();
    for (const wrapper of providers) {
      const target = classOf(wrapper);
      if (!isClass(target)) {
        continue;
      }
      for (const method of scanner.getAllMethodNames(target.prototype)) {
        const handler = methodOf(target.prototype, method);
        const metadata =
          handler === undefined
            ? undefined
            : readMetadata(
                isRemoteHandlerMetadata,
                REMOTE_HANDLER_METADATA,
                handler,
              );
        if (metadata === undefined) {
          continue;
        }
        const perJob = wrapper.isTransient || !wrapper.isDependencyTreeStatic();
        if (!perJob) {
          if (isObjectLike(wrapper.instance) && seen.has(wrapper.instance)) {
            continue;
          }
        }
        const label = `${target.name}.${method}`;
        const existing = labels.get(metadata.name);
        if (existing !== undefined) {
          problems.push(
            `two @RemoteHandler methods for job "${metadata.name}", ${existing} and ${label}`,
          );
          continue;
        }
        labels.set(metadata.name, label);
        const enhancers = metadata.options?.enhancers ?? true;
        checkHandlerMethod(wrapper, target, method, label, enhancers, problems);
        const invoke = handlerInvoker<
          RemoteJob,
          RemoteContext & PipelineContext
        >(
          { ecc: this.ecc, moduleRef: this.moduleRef },
          wrapper,
          method,
          perJob,
          {
            label,
            handlerName: metadata.name,
            enhancers,
            onDenied: metadata.options?.onDenied,
            onInvalid: metadata.options?.onInvalid,
          },
        );
        // A remote context carries no logger, which the pipeline's decorators and
        // interceptor read: this one is Nest's, so it reaches `app.useLogger()`.
        const logger = resolveLogger(new Logger("BunRemoteExecutor"));
        handlers[metadata.name] = (job, ctx: RemoteContext) =>
          invoke(job, { ...ctx, logger });
      }
      if (typeof wrapper.instance === "object" && wrapper.instance !== null) {
        seen.add(wrapper.instance);
      }
    }
    if (labels.size === 0) {
      this.#logger.warn(
        "BunRemoteExecutorModule is imported, and no @RemoteHandler exists, so the executor runs nothing but its canary",
      );
    }
    assertNoProblems(problems);
    const { path: _path, drainOnShutdown: _drain, ...options } = this.options;
    this.#executor = createRemoteExecutor({ ...options, handlers });
  }
}

/** The module around its options provider. */
function moduleOf(
  optionsProvider: DynamicModule["providers"],
  imports: DynamicModule["imports"],
): DynamicModule {
  return {
    module: BunRemoteExecutorModule,
    imports: [DiscoveryModule, ...(imports ?? [])],
    // So an application's own providers can inject it, for readiness() and drain().
    exports: [BunRemoteExecutorHost],
    providers: [
      ...(optionsProvider ?? []),
      {
        provide: BunRemoteExecutorHost,
        useFactory: (
          options: BunRemoteExecutorModuleOptions,
          adapterHost: HttpAdapterHost,
          discovery: DiscoveryService,
          ecc: ExternalContextCreator,
          moduleRef: ModuleRef,
        ) =>
          new BunRemoteExecutorHost(
            options,
            adapterHost,
            discovery,
            ecc,
            moduleRef,
          ),
        inject: [
          EXECUTOR_OPTIONS,
          HttpAdapterHost,
          DiscoveryService,
          ExternalContextCreator,
          ModuleRef,
        ],
      },
    ],
  };
}

/**
 * A remote executor on the Nest application: `createRemoteExecutor()`, with its handlers
 * collected from `@RemoteHandler` methods on any provider and mounted on the adapter. The
 * signature covers the exact bytes sent, and the module hands the executor those bytes on
 * any adapter whose `retainBuffer` is on (the default).
 *
 * ```ts
 * BunRemoteExecutorModule.forRootAsync({
 *   inject: [ConfigService],
 *   useFactory: (config: ConfigService) => ({
 *     path: "/jobs",
 *     secret: config.getOrThrow("EXECUTOR_SECRET"),
 *   }),
 * });
 * ```
 */
export class BunRemoteExecutorModule {
  /**
   * The module with its options given now.
   *
   * @param options See {@link BunRemoteExecutorModuleOptions}.
   */
  static forRoot(options: BunRemoteExecutorModuleOptions): DynamicModule {
    return moduleOf(
      [{ provide: EXECUTOR_OPTIONS, useFactory: () => options }],
      [],
    );
  }

  /**
   * The module with its options built while the application boots, for a secret from
   * configuration above all.
   *
   * @param options Where the options come from.
   */
  static forRootAsync(
    options: BunRemoteExecutorModuleAsyncOptions,
  ): DynamicModule {
    return moduleOf(
      [
        {
          provide: EXECUTOR_OPTIONS,
          useFactory: options.useFactory,
          inject: [...(options.inject ?? [])],
        },
      ],
      options.imports,
    );
  }
}

Module({})(BunRemoteExecutorModule);
