import type {
  BunJobsOptions,
  BunRunnerOptions,
  RemoteEndpointTarget,
  RemoteRunnerEndpoint,
  RemoteRunnerOptions,
  RemoteWorkerOptions,
  SummonPolicy,
} from "@bunnery/jobs";
import type { LoggerLike, LogValue } from "@bunnery/common";
import type {
  DynamicModule,
  FactoryProvider,
  InjectionToken,
  ModuleMetadata,
  OnApplicationShutdown,
  OnModuleInit,
  OptionalFactoryDependency,
  Provider,
  Type,
} from "@nestjs/common";
import type { BunJobsApplicationRole } from "./applicationRole";
import type { BunJobsWorkerOptions } from "./decorators/consumer";
import type { BunJobsShutdownOptions } from "./explorer";
import type { QueueTokenClass } from "./queueToken";
import type { BunJobsQueueOptions } from "./registry";
import { BunJobs } from "@bunnery/jobs";
import { ConfigError, noopLogger } from "@bunnery/common";
import { Logger, Module } from "@nestjs/common";
import {
  DiscoveryModule,
  DiscoveryService,
  ExternalContextCreator,
  ModuleRef,
} from "@nestjs/core";
import {
  BunJobsExplorer,
  RegisteredRemoteWorker,
  RegisteredWorker,
} from "./explorer";
import { BUN_JOBS_APPLICATION_ROLE } from "./applicationRole";
import { BunJobsLifecycle } from "./lifecycle";
import { requireQueueToken } from "./queueToken";
import {
  assertNoProblems,
  BunJobsRegistry,
  BunJobsRegistryModule,
  declareQueueFactory,
} from "./registry";
import {
  getBunJobsOptionsToken,
  getBunJobsToken,
  getJobsNotifierToken,
  getQueueToken,
  getRunnerToken,
  getSummonControllerToken,
  getWorkerToken,
} from "./tokens";
import type { BunJobsModuleContext } from "./moduleContext";
import { readValue } from "../reflection";

/** What every form of the module takes beside the context's own options. */
export interface BunJobsModuleContextOptions {
  /**
   * Registers the module globally, so `registerQueue()` in a feature module
   * needs nothing but itself. Defaults to `true`. With `false`, reach the
   * context by importing this same module; `registerQueueAsync({ imports })`
   * is how a queue does.
   */
  isGlobal?: boolean;
  /**
   * The context's name, for an application with several: its tokens are then
   * `getBunJobsToken(name)` and `getQueueToken(queue, name)`, and only the
   * unnamed one is provided under the class `BunJobs`. Letters, digits, `_`,
   * `.` and `-`.
   */
  name?: string;
  /**
   * A named class extending `BunJobs<Jobs>`, provided as well, so a typed
   * registry keeps its compile-time checks where it is injected. It must be
   * named: an anonymous one fails declaration emit (`TS4094`). Nothing is an
   * instance of it. `class AppJobs extends BunJobs<Jobs> {}` fits as it is:
   * the module reads it as a `BunJobsModuleContext`.
   */
  token?: abstract new (...args: never[]) => BunJobsModuleContext;
}

/** How the module runs the workers it builds. */
export interface BunJobsRunOptions {
  /**
   * Whether workers start at bootstrap. Defaults to `true`. With `false`,
   * discovery still runs and the handlers are built, but nothing claims a job
   * until `BunJobsLifecycle.start()`: for tests, and for summoned processes.
   */
  autoStart?: boolean;
  /**
   * How workers drain on `app.close()`: `{ timeout, force }`, passed to each
   * `worker.close()`. `timeout` defaults to `30_000` ms. A job still running at
   * the timeout has its signal aborted and its lock left to lapse for the
   * stalled sweep.
   */
  shutdown?: BunJobsShutdownOptions;
  /** What `jobs.start()` is given for `@DefineJob`: the registry worker's options. */
  registryWorker?: Parameters<BunJobs["start"]>[0];
  /**
   * Whether handlers run through the Nest pipeline (guards, interceptors, pipes,
   * filters, parameter decorators). Defaults to `true`, and global enhancers apply
   * too, as for microservices and GraphQL. With `false`, each method is called
   * directly as `(job, ctx)`. A class's own `enhancers` wins.
   */
  enhancers?: boolean;
  /**
   * The queue `@Cron` and `@Every` use unless they name one. Defaults to
   * `"nest-schedule"`. Name it if something else in the namespace owns that one.
   */
  scheduleQueue?: string;
  /**
   * Whether to remove, at boot, the stored series on a schedule queue that no `@Cron`
   * or `@Every` in this process declares. Defaults to `false`, which logs one `warn`
   * naming them: during a rolling deploy the old version may still declare a series
   * the new one dropped. Turn it on for an app that deploys one version at a time,
   * and with no other service on the namespace using that queue. It counts only series
   * shaped as these decorators add them, whose job name is their key.
   */
  pruneSchedules?: boolean;
}

/** The context's options when the module builds it. */
export interface BunJobsBuildOptions
  extends Omit<BunJobsOptions, "logger">, BunJobsRunOptions {
  /** Not given: the module builds the context, and closes it. */
  jobs?: undefined;
  /**
   * Where @bunnery/jobs logs: anything `resolveLogger` accepts. Defaults to
   * `new Logger("BunJobs")` from `@nestjs/common`, so its records reach
   * `app.useLogger()`. `false` drops them.
   */
  logger?: LoggerLike | false;
}

/**
 * The context's options when the module borrows one. The workers the module
 * builds on it are the module's, and it closes them; the context stays open.
 */
export interface BunJobsBorrowOptions extends BunJobsRunOptions {
  /**
   * An existing context to use instead of building one. The application owns
   * it, so the module never closes it. A typed `BunJobs<Jobs>` fits as it is:
   * the module calls only the members `BunJobsModuleContext` names.
   */
  jobs: BunJobsModuleContext;
}

/** What `forRootAsync()`'s factory or options class answers with. */
export type BunJobsContextOptions = BunJobsBuildOptions | BunJobsBorrowOptions;

/** What {@link BunJobsModule.forRoot} accepts. */
export type BunJobsModuleOptions = BunJobsContextOptions &
  BunJobsModuleContextOptions;

/** A class that builds the context's options, for `forRootAsync({ useClass })`. */
export interface BunJobsOptionsFactory {
  /** Builds the options. */
  createBunJobsOptions: () =>
    BunJobsContextOptions | Promise<BunJobsContextOptions>;
}

/**
 * What {@link BunJobsModule.forRootAsync} accepts. `isGlobal`, `name` and
 * `token` are given here rather than by the factory, since Nest needs them
 * before any factory runs.
 */
export interface BunJobsModuleAsyncOptions
  extends BunJobsModuleContextOptions, Pick<ModuleMetadata, "imports"> {
  /** Providers injected into {@link useFactory}. */
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Builds the options, with whatever {@link inject} resolved. */
  useFactory?: (
    ...args: never[]
  ) => BunJobsContextOptions | Promise<BunJobsContextOptions>;
  /** A class the module builds, whose `createBunJobsOptions()` gives the options. */
  useClass?: Type<BunJobsOptionsFactory>;
  /** The same, from a provider `imports` can reach. */
  useExisting?: Type<BunJobsOptionsFactory>;
}

/**
 * One queue to register.
 *
 * @typeParam TData What `add` takes.
 * @typeParam TResult What a job's `returnValue` is.
 */
export interface RegisterQueueOptions<TData = unknown, TResult = unknown> {
  /** The queue's name, or its `@QueueToken()` class. */
  name: string | QueueTokenClass;
  /**
   * The context's `name`; the default context when left out. A token class
   * names its own, and this must not disagree with it.
   */
  context?: string;
  /**
   * The options it is created with, `schema` included. They apply when it is
   * created, so two registrations of one queue must not differ: that is a
   * `ConfigError` at boot. A registration with none asks for nothing.
   */
  options?: BunJobsQueueOptions<TData, TResult>;
  /**
   * Summon compute for this queue: `jobs.summonController(queue, policy)`, built while
   * Nest builds providers and injectable with `@InjectSummonController`. A queue named
   * here and in the context's `summon` option, or given two policies, is a `ConfigError`
   * at boot. A group or a shared unit goes in the `summon` option.
   */
  summon?: SummonPolicy;
}

/** One queue to register with options built while the application boots. */
export interface RegisterQueueAsyncOptions extends Pick<
  ModuleMetadata,
  "imports"
> {
  /** The queue's name, or its `@QueueToken()` class. */
  name: string | QueueTokenClass;
  /**
   * The context's `name`; the default context when left out. A token class
   * names its own, and this must not disagree with it.
   */
  context?: string;
  /** Providers injected into {@link useFactory}. */
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Builds the queue's options, with whatever {@link inject} resolved. */
  useFactory: (
    ...args: never[]
  ) =>
    | Pick<RegisterQueueOptions, "options" | "summon">
    | Promise<Pick<RegisterQueueOptions, "options" | "summon">>;
}

/** One processor file to run as a worker the module owns. */
export interface RegisterWorkerOptions {
  /** The queue's name, or its `@QueueToken()` class. */
  queue: string | QueueTokenClass;
  /**
   * The context's `name`; the default context when left out. A token class
   * names its own, and this must not disagree with it.
   */
  context?: string;
  /** The file: its path or URL, as `jobs.worker()` takes it. */
  processor: string | URL;
  /**
   * The worker's options, `target` above all: `"worker-thread"`,
   * `"child-process"`, `{ kind: "container", … }`. A file has no Nest pipeline
   * and no DI of its own.
   */
  options?: BunJobsWorkerOptions;
}

/**
 * One remote worker to register: a worker whose attempts run on a remote
 * executor, as `jobs.remoteWorker(queue, target, options)` builds it. The
 * queue and its context, the `target`, and the rest of the worker's options
 * beside them.
 */
export type RegisterRemoteWorkerOptions<
  TData = unknown,
  TResult = unknown,
> = Omit<
  RemoteWorkerOptions<TData, TResult>,
  "namespace" | "driver" | "autorun"
> & {
  /** The queue's name, or its `@QueueToken()` class. */
  queue: string | QueueTokenClass;
  /**
   * The context's `name`; the default context when left out. A token class
   * names its own, and this must not disagree with it.
   */
  context?: string;
  /**
   * The remote executor the attempts run on: its `url` or a compute
   * `provider`, the `secret` it shares, and the endpoint's other options
   * (`binding`, `heartbeat`, `health`, `sessions`, …). `kind` may be left out.
   */
  target: Omit<RemoteEndpointTarget, "kind"> & { kind?: "endpoint" };
};

/**
 * One remote worker to register with its target and options built while the
 * application boots, so the secret can come from configuration.
 */
export interface RegisterRemoteWorkerAsyncOptions<
  TData = unknown,
  TResult = unknown,
> extends Pick<ModuleMetadata, "imports"> {
  /** The queue's name, or its `@QueueToken()` class. */
  queue: string | QueueTokenClass;
  /**
   * The context's `name`; the default context when left out. A token class
   * names its own, and this must not disagree with it.
   */
  context?: string;
  /** Providers injected into {@link useFactory}. */
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  /**
   * Builds `{ target, ...options }`, as {@link RegisterRemoteWorkerOptions}
   * takes them without `queue` and `context`, with whatever {@link inject}
   * resolved.
   */
  useFactory: (
    ...args: never[]
  ) =>
    | Omit<RegisterRemoteWorkerOptions<TData, TResult>, "queue" | "context">
    | Promise<
        Omit<RegisterRemoteWorkerOptions<TData, TResult>, "queue" | "context">
      >;
}

/**
 * One runner to register: `jobs.runner()`'s options, and its context. A runner runs a
 * **file**, since a DI method cannot be its handler: `@Cron` is for a method.
 */
export type RegisterRunnerOptions = Omit<
  BunRunnerOptions,
  "namespace" | "driver"
> & {
  /** The context's `name`; the default context when left out. */
  context?: string;
};

/**
 * One remote runner to register: a runner whose runs happen on a remote
 * executor, as `jobs.remoteRunner(id, target, options)` builds it. Its id
 * and context, the `target`, and the rest of the runner's options beside
 * them.
 */
export type RegisterRemoteRunnerOptions<TArgs = unknown> = Omit<
  RemoteRunnerOptions<TArgs>,
  "namespace" | "driver"
> & {
  /** The runner's id: the executor's `runs` handler is found by it. */
  id: string;
  /** The context's `name`; the default context when left out. */
  context?: string;
  /**
   * The remote executor its runs go to: its `url` or a compute `provider`,
   * the `secret` it shares, and the endpoint's other options (`binding`,
   * `heartbeat`, `health`, `sessions`, …). `kind` may be left out.
   */
  target: RemoteRunnerEndpoint;
};

/**
 * One remote runner to register with its target and options built while the
 * application boots, so the secret can come from configuration.
 */
export interface RegisterRemoteRunnerAsyncOptions<TArgs = unknown> extends Pick<
  ModuleMetadata,
  "imports"
> {
  /** The runner's id: the executor's `runs` handler is found by it. */
  id: string;
  /** The context's `name`; the default context when left out. */
  context?: string;
  /** Providers injected into {@link useFactory}. */
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  /**
   * Builds `{ target, ...options }`, as {@link RegisterRemoteRunnerOptions}
   * takes them without `id` and `context`, with whatever {@link inject}
   * resolved.
   */
  useFactory: (
    ...args: never[]
  ) =>
    | Omit<RegisterRemoteRunnerOptions<TArgs>, "id" | "context">
    | Promise<Omit<RegisterRemoteRunnerOptions<TArgs>, "id" | "context">>;
}

/** A context this module provides. */
interface ContextEntry {
  /** The context. */
  readonly jobs: BunJobsModuleContext;
  /** Whether the module built it, and so closes it. */
  readonly owned: boolean;
}

/** The provider of a module's {@link ContextEntry}. Never leaves its module. */
const CONTEXT_ENTRY = Symbol("BUN_JOBS_CONTEXT_ENTRY");

/**
 * What makes each call of `forRoot()` and `registerQueue()` a module of its
 * own. Nest tells dynamic modules apart by hashing their metadata, and a
 * factory hashes as its source text, so two calls that differ only in what
 * their factories close over would otherwise become one.
 */
const MODULE_CALL = Symbol("BUN_JOBS_MODULE_CALL");

/** The provider of one `registerWorker()`. The explorer finds it by its class. */
const REGISTERED_WORKER = Symbol("BUN_JOBS_REGISTERED_WORKER");

/** The provider of one `registerRemoteWorker()`. The explorer finds it by its class. */
const REGISTERED_REMOTE_WORKER = Symbol("BUN_JOBS_REGISTERED_REMOTE_WORKER");

/**
 * The module of one remote runner: a provider under its runner token that
 * builds it with `jobs.remoteRunner()` from what `make` returns, and
 * registers it with the context's runners.
 */
function remoteRunnerModule<TArgs>(
  caller: string,
  id: string,
  context: string | undefined,
  imports: NonNullable<ModuleMetadata["imports"]>,
  inject: (InjectionToken | OptionalFactoryDependency)[],
  make: (
    ...args: never[]
  ) =>
    | Omit<RegisterRemoteRunnerOptions<TArgs>, "id" | "context">
    | Promise<Omit<RegisterRemoteRunnerOptions<TArgs>, "id" | "context">>,
): DynamicModule {
  if (typeof id !== "string" || id.length === 0) {
    throw new ConfigError(`${caller}: id must be a non-empty string`, {
      id,
    });
  }
  const token = getRunnerToken(id, context);
  // What `make` returns, a provider of its own: Nest calls it with what
  // `inject` resolved, and hands its answer to the runner's provider.
  const options = Symbol(`BUN_JOBS_REMOTE_RUNNER_OPTIONS ${id}`);
  return {
    module: BunJobsModule,
    imports: [BunJobsRegistryModule, ...imports],
    providers: [
      { provide: MODULE_CALL, useValue: crypto.randomUUID() },
      { provide: options, useFactory: make, inject },
      {
        provide: token,
        useFactory: (
          jobs: BunJobsModuleContext | undefined,
          registry: BunJobsRegistry,
          made: Omit<
            RegisterRemoteRunnerOptions<TArgs>,
            "id" | "context"
          > | null,
        ) => {
          if (jobs === undefined) {
            throw new ConfigError(
              `BunJobsModule: remote runner "${id}" is registered, but this module cannot see ${context === undefined ? "BunJobsModule.forRoot()" : `BunJobsModule.forRoot({ name: "${context}" })`}`,
              { runner: id, context },
            );
          }
          if (
            typeof made !== "object" ||
            made === null ||
            Array.isArray(made)
          ) {
            throw new ConfigError(
              `${caller}: the factory for runner "${id}" must return { target, ...options }, not ${made === null ? "null" : Array.isArray(made) ? "an array" : typeof made}`,
              { runner: id, context },
            );
          }
          const { target, ...rest } = made;
          const runner = jobs.remoteRunner(id, target, rest);
          registry.addRunner(context, runner);
          return runner;
        },
        inject: [contextDependency(context), BunJobsRegistry, options],
      },
    ],
    exports: [token],
  };
}

/** Builds or takes the context the options describe. */
function buildEntry(options: BunJobsContextOptions): ContextEntry {
  if (options.jobs !== undefined) {
    return { jobs: options.jobs, owned: false };
  }
  const {
    jobs: _jobs,
    logger,
    autoStart: _autoStart,
    shutdown: _shutdown,
    registryWorker: _registryWorker,
    enhancers: _enhancers,
    scheduleQueue: _scheduleQueue,
    pruneSchedules: _pruneSchedules,
    ...context
  } = options;
  return {
    jobs: new BunJobs({
      ...context,
      logger: logger === false ? noopLogger : (logger ?? new Logger("BunJobs")),
    }),
    owned: true,
  };
}

/**
 * Boots and closes one context. The module class holds nothing, because each
 * `registerQueue()` is a module of that class too.
 */
export class BunJobsContextOwner
  implements OnModuleInit, OnApplicationShutdown
{
  constructor(
    /** The context, and whether it is the module's to close. */
    private readonly entry: ContextEntry,
    /** What the application registered. */
    private readonly registry: BunJobsRegistry,
  ) {}

  /** Runs the boot checks: every provider exists by now, no job has run. */
  onModuleInit(): void {
    assertNoProblems(this.registry.problems());
  }

  /** Closes the context if this module built it, once the HTTP server has drained. */
  async onApplicationShutdown(): Promise<void> {
    if (this.entry.owned) {
      await this.entry.jobs.close();
    }
  }
}

/** Refuses a context name no token can hold. */
function assertContextName(name: string | undefined): void {
  if (name !== undefined && !/^[\w.-]+$/.test(name)) {
    throw new ConfigError(
      `BunJobsModule: a context's name may only contain letters, digits, "_", "." and "-", got "${name}"`,
    );
  }
}

/** The module around a context's options provider(s). */
function moduleOf(
  options: BunJobsModuleContextOptions,
  optionProviders: Provider[],
  imports: DynamicModule["imports"],
): DynamicModule {
  const { name, token, isGlobal = true } = options;
  assertContextName(name);
  const optionsToken = getBunJobsOptionsToken(name);
  const contextToken = getBunJobsToken(name);
  const notifierToken = getJobsNotifierToken(name);
  const aliases: InjectionToken[] = [
    ...(name === undefined ? [BunJobs] : []),
    ...(token === undefined ? [] : [token]),
  ];
  return {
    module: BunJobsModule,
    global: isGlobal,
    imports: [DiscoveryModule, BunJobsRegistryModule, ...(imports ?? [])],
    providers: [
      { provide: MODULE_CALL, useValue: crypto.randomUUID() },
      ...optionProviders,
      {
        provide: CONTEXT_ENTRY,
        useFactory: (
          contextOptions: BunJobsContextOptions,
          registry: BunJobsRegistry,
        ) => {
          registry.declareContext(name);
          return buildEntry(contextOptions);
        },
        inject: [optionsToken, BunJobsRegistry],
      },
      {
        provide: contextToken,
        useFactory: (entry: ContextEntry) => entry.jobs,
        inject: [CONTEXT_ENTRY],
      },
      ...aliases.map((alias) => ({
        provide: alias,
        useExisting: contextToken,
      })),
      {
        provide: BunJobsContextOwner,
        useFactory: (entry: ContextEntry, registry: BunJobsRegistry) =>
          new BunJobsContextOwner(entry, registry),
        inject: [CONTEXT_ENTRY, BunJobsRegistry],
      },
      {
        provide: BunJobsExplorer,
        useFactory: (
          entry: ContextEntry,
          contextOptions: BunJobsContextOptions,
          registry: BunJobsRegistry,
          discovery: DiscoveryService,
          moduleRef: ModuleRef,
          ecc: ExternalContextCreator,
          role?: BunJobsApplicationRole,
        ) => {
          const explorer = new BunJobsExplorer(
            name,
            entry.jobs,
            contextOptions,
            registry,
            discovery,
            moduleRef,
            ecc,
            role,
          );
          registry.addWorkers(explorer);
          return explorer;
        },
        inject: [
          CONTEXT_ENTRY,
          optionsToken,
          BunJobsRegistry,
          DiscoveryService,
          ModuleRef,
          ExternalContextCreator,
          { token: BUN_JOBS_APPLICATION_ROLE, optional: true },
        ],
      },
      {
        provide: BunJobsLifecycle,
        useFactory: (registry: BunJobsRegistry) => registry.lifecycle,
        inject: [BunJobsRegistry],
      },
      {
        provide: notifierToken,
        useFactory: async (
          explorer: BunJobsExplorer,
          registry: BunJobsRegistry,
        ) =>
          registry.isRequested(notifierToken)
            ? await explorer.openInjectedNotifier()
            : undefined,
        inject: [BunJobsExplorer, BunJobsRegistry],
      },
    ],
    exports: [
      contextToken,
      optionsToken,
      BunJobsLifecycle,
      notifierToken,
      ...aliases,
    ],
  };
}

/** The tokens one registration provides, and the queue and context it names. */
function targetOf(
  entry: Pick<RegisterQueueOptions, "name" | "context">,
  caller: string,
): {
  queue: string;
  context: string | undefined;
  tokens: readonly [InjectionToken, ...InjectionToken[]];
} {
  if (typeof entry.name === "string") {
    return {
      queue: entry.name,
      context: entry.context,
      tokens: [getQueueToken(entry.name, entry.context)],
    };
  }
  const { queue, context } = requireQueueToken(entry.name, caller);
  if (entry.context !== undefined && entry.context !== context) {
    throw new ConfigError(
      `${caller}: ${entry.name.name} is @QueueToken("${queue}"${context === undefined ? "" : `, "${context}"`}), but its registration says context "${entry.context}"`,
    );
  }
  return {
    queue,
    context,
    tokens: [entry.name, getQueueToken(queue, context)],
  };
}

/** What a queue provider's factory says when there is no context to take it from. */
function missingContext(
  queue: string,
  context: string | undefined,
): ConfigError {
  const forRoot =
    context === undefined
      ? "BunJobsModule.forRoot()"
      : `BunJobsModule.forRoot({ name: "${context}" })`;
  return new ConfigError(
    `BunJobsModule: queue "${queue}" is registered, but this module cannot see ${forRoot}. Import it once in the application; one with isGlobal: false reaches a queue through registerQueueAsync({ imports })`,
    { queue, context },
  );
}

/** Where a queue provider finds its context, or `undefined` for a clear error. */
function contextDependency(context: string | undefined) {
  return { token: getBunJobsToken(context), optional: true };
}

/** The handle `@InjectWorker()` injects for a queue. */
function workerRefProvider(
  queue: string,
  context: string | undefined,
): Provider {
  return {
    provide: getWorkerToken(queue, context),
    useFactory: (registry: BunJobsRegistry) =>
      registry.workerRef(context, queue),
    inject: [BunJobsRegistry],
  };
}

/** A queue's summon controller; see {@link BunJobsRegistry.summonController}. */
function summonProvider<TMade = undefined>(
  queue: string,
  context: string | undefined,
  policyOf: (
    made: TMade,
  ) => SummonPolicy | undefined | Promise<SummonPolicy | undefined>,
  made?: InjectionToken,
): Provider {
  const token = getSummonControllerToken(queue, context);
  return {
    provide: token,
    useFactory: async (
      jobs: BunJobsModuleContext | undefined,
      registry: BunJobsRegistry,
      value: TMade,
    ) => {
      const policy = await policyOf(value);
      const requested = registry.isRequested(token);
      if (jobs === undefined) {
        if (policy === undefined && !requested) {
          return undefined;
        }
        throw missingContext(queue, context);
      }
      return registry.summonController(context, queue, policy, jobs, requested);
    },
    inject: [
      contextDependency(context),
      BunJobsRegistry,
      ...(made === undefined ? [] : [made]),
    ],
  };
}

/** The first token an entry provides, and aliases of it for the others. */
function queueProviders(
  tokens: readonly [InjectionToken, ...InjectionToken[]],
  factory: Pick<FactoryProvider, "useFactory" | "inject">,
): Provider[] {
  const [first, ...others] = tokens;
  return [
    { provide: first, ...factory },
    ...others.map((token) => ({ provide: token, useExisting: first })),
  ];
}

/**
 * The @bunnery/jobs context, and its queues, as a NestJS module: one `BunJobs`,
 * built from options or borrowed, with injectable queues.
 *
 * ```ts
 * @Module({
 *   imports: [
 *     BunJobsModule.forRoot({ namespace: "shop", driver: { type: "redis", url } }),
 *     BunJobsModule.registerQueue({ name: "emails" }),
 *   ],
 *   providers: [SignupService],
 * })
 * export class AppModule {}
 *
 * class SignupService {
 *   constructor(@InjectQueue("emails") private readonly emails: BunQueue<Email>) {}
 * }
 * ```
 *
 * A context the module built closes in `onApplicationShutdown`, after the HTTP
 * server has stopped; a borrowed one stays the application's. The checks run
 * in `onModuleInit`, and collect every problem into one @bunnery/common
 * `ConfigError`: two `forRoot()`s for one context, two registrations of one
 * queue with different options, and decorator metadata that is off.
 */
export class BunJobsModule {
  /**
   * The module with its options given now. Takes every `BunJobs` option
   * (`namespace`, `driver`, …), or `jobs` to borrow a context, beside the
   * module's own.
   *
   * @param options See {@link BunJobsModuleOptions}.
   * @throws ConfigError on a `name` no token can hold.
   */
  static forRoot(options: BunJobsModuleOptions): DynamicModule {
    const { isGlobal, name, token, ...context } = options;
    return moduleOf(
      options,
      [
        {
          provide: getBunJobsOptionsToken(name),
          useFactory: () => context,
        },
      ],
      [],
    );
  }

  /**
   * The module with its options built while the application boots: by a
   * factory with injected providers (`useFactory` + `inject`), or by a
   * {@link BunJobsOptionsFactory} class (`useClass`, or an existing provider
   * with `useExisting`).
   *
   * @param options Where the options come from.
   * @throws ConfigError when none of the three is given, or on a `name` no
   * token can hold.
   */
  static forRootAsync(options: BunJobsModuleAsyncOptions): DynamicModule {
    const optionsToken = getBunJobsOptionsToken(options.name);
    const providers: Provider[] = [];
    if (options.useFactory !== undefined) {
      providers.push({
        provide: optionsToken,
        useFactory: options.useFactory,
        inject: [...(options.inject ?? [])],
      });
    } else {
      const factory = options.useExisting ?? options.useClass;
      if (factory === undefined) {
        throw new ConfigError(
          "BunJobsModule.forRootAsync(): give useFactory, useClass or useExisting",
        );
      }
      if (options.useExisting === undefined) {
        providers.push({ provide: factory, useClass: factory });
      }
      providers.push({
        provide: optionsToken,
        useFactory: async (made: BunJobsOptionsFactory) =>
          made.createBunJobsOptions(),
        inject: [factory],
      });
    }
    return moduleOf(options, providers, options.imports);
  }

  /**
   * Makes queues injectable, by name and, for a `@QueueToken()` class, by the
   * class. Each entry is a `{ name, context?, options? }` or a token class.
   * The module exports them, so import this where they are injected.
   *
   * @param queues The queues.
   */
  static registerQueue<TData = unknown, TResult = unknown>(
    ...queues: (RegisterQueueOptions<TData, TResult> | QueueTokenClass)[]
  ): DynamicModule {
    const providers: Provider[] = [
      { provide: MODULE_CALL, useValue: crypto.randomUUID() },
    ];
    const exported: InjectionToken[] = [];
    for (const entry of queues) {
      // The types refuse a string, but a JavaScript caller can pass one.
      const given: LogValue = readValue(entry);
      if (typeof given === "string") {
        throw new ConfigError(
          `BunJobsModule.registerQueue("${given}"): an entry is an object or a @QueueToken() class, so write { name: "${given}" }`,
        );
      }
      const registered: RegisterQueueOptions<TData, TResult> =
        typeof entry === "function" ? { name: entry } : entry;
      const { queue, context, tokens } = targetOf(
        registered,
        "BunJobsModule.registerQueue()",
      );
      const declaration = {
        queue,
        context,
        options: registered.options,
        async: false,
      };
      providers.push(
        ...queueProviders(tokens, {
          useFactory: declareQueueFactory(
            (
              jobs: BunJobsModuleContext | undefined,
              registry: BunJobsRegistry,
            ) => {
              if (jobs === undefined) {
                throw missingContext(queue, context);
              }
              return registry.queue(declaration, jobs);
            },
            declaration,
          ),
          inject: [contextDependency(context), BunJobsRegistry],
        }),
        workerRefProvider(queue, context),
        summonProvider(queue, context, () => registered.summon),
      );
      exported.push(
        ...tokens,
        getWorkerToken(queue, context),
        getSummonControllerToken(queue, context),
      );
    }
    return {
      module: BunJobsModule,
      imports: [BunJobsRegistryModule],
      providers,
      exports: exported,
    };
  }

  /**
   * {@link registerQueue} with each queue's options built by a factory, with
   * injected providers.
   *
   * @param queues The queues.
   */
  static registerQueueAsync(
    ...queues: RegisterQueueAsyncOptions[]
  ): DynamicModule {
    const providers: Provider[] = [
      { provide: MODULE_CALL, useValue: crypto.randomUUID() },
    ];
    const exported: InjectionToken[] = [];
    const imports: DynamicModule["imports"] = [BunJobsRegistryModule];
    for (const entry of queues) {
      const { queue, context, tokens } = targetOf(
        entry,
        "BunJobsModule.registerQueueAsync()",
      );
      const declaration = { queue, context, async: true };
      imports.push(...(entry.imports ?? []));
      // One call of the factory, for the queue's options and its summon
      // policy: a provider of its own, which both inject.
      const made = Symbol(`BUN_JOBS_QUEUE_OPTIONS ${queue}`);
      type Made = Pick<RegisterQueueOptions, "options" | "summon">;
      providers.push(
        {
          provide: made,
          useFactory: entry.useFactory,
          inject: entry.inject ?? [],
        },
        ...queueProviders(tokens, {
          useFactory: declareQueueFactory(
            (
              jobs: BunJobsModuleContext | undefined,
              registry: BunJobsRegistry,
              { options }: Made,
            ) => {
              if (jobs === undefined) {
                throw missingContext(queue, context);
              }
              return registry.queue(declaration, jobs, options);
            },
            declaration,
          ),
          inject: [contextDependency(context), BunJobsRegistry, made],
        }),
        workerRefProvider(queue, context),
        summonProvider(queue, context, ({ summon }: Made) => summon, made),
      );
      exported.push(
        ...tokens,
        getWorkerToken(queue, context),
        getSummonControllerToken(queue, context),
      );
    }
    return { module: BunJobsModule, imports, providers, exports: exported };
  }

  /**
   * Registers runners with the context: built with `jobs.runner()`, started at
   * bootstrap (unless `autoStart: false`), and stopped when workers drain. Each is
   * injectable with `@InjectRunner(id, context?)` where this is imported, and
   * `@OnRunnerEvent` hears it. An id registered twice in one context is @bunnery/jobs'
   * `ConfigError`.
   *
   * @param runners The runners.
   */
  static registerRunner(...runners: RegisterRunnerOptions[]): DynamicModule {
    const providers: Provider[] = [
      { provide: MODULE_CALL, useValue: crypto.randomUUID() },
    ];
    const exported: InjectionToken[] = [];
    for (const { context, ...options } of runners) {
      const token = getRunnerToken(options.id, context);
      providers.push({
        provide: token,
        useFactory: (
          jobs: BunJobsModuleContext | undefined,
          registry: BunJobsRegistry,
        ) => {
          if (jobs === undefined) {
            throw new ConfigError(
              `BunJobsModule: runner "${options.id}" is registered, but this module cannot see ${context === undefined ? "BunJobsModule.forRoot()" : `BunJobsModule.forRoot({ name: "${context}" })`}`,
              { runner: options.id, context },
            );
          }
          const runner = jobs.runner(options);
          registry.addRunner(context, runner);
          return runner;
        },
        inject: [contextDependency(context), BunJobsRegistry],
      });
      exported.push(token);
    }
    return {
      module: BunJobsModule,
      imports: [BunJobsRegistryModule],
      providers,
      exports: exported,
    };
  }

  /**
   * Registers a runner whose runs happen on a remote executor, as
   * `jobs.remoteRunner()` builds it: the schedule, the history, the overlap
   * rules, stop and kill stay with the runner, while the handler the
   * executor registered under its id in `createRemoteExecutor({ runs })`
   * runs each run. It starts at bootstrap (unless `autoStart: false`) and
   * stops with the others; `@InjectRunner(id, context?)` injects it where
   * this is imported, and `@OnRunnerEvent` hears it.
   *
   * ```ts
   * BunJobsModule.registerRemoteRunner({
   *   id: "nightly-report",
   *   target: { url: "https://reports.example.com/jobs", secret },
   *   schedule: "0 2 * * *",
   * })
   * ```
   *
   * An id registered twice in one context is @bunnery/jobs' `ConfigError`, as
   * is a target it refuses (one with no `secret`, say).
   *
   * @param runner The id, its context, the target and the runner's options.
   */
  static registerRemoteRunner<TArgs = unknown>(
    runner: RegisterRemoteRunnerOptions<TArgs>,
  ): DynamicModule {
    const { id, context, target, ...options } = runner;
    return remoteRunnerModule(
      "BunJobsModule.registerRemoteRunner()",
      id,
      context,
      [],
      [],
      () => ({ target, ...options }),
    );
  }

  /**
   * {@link registerRemoteRunner} with the target and the runner's options
   * built by a factory, with injected providers: the secret read from
   * configuration rather than written in the module.
   *
   * ```ts
   * BunJobsModule.registerRemoteRunnerAsync({
   *   id: "nightly-report",
   *   imports: [ConfigModule],
   *   inject: [ConfigService],
   *   useFactory: (config: ConfigService) => ({
   *     target: {
   *       url: config.getOrThrow("REPORTS_EXECUTOR_URL"),
   *       secret: config.getOrThrow("REPORTS_EXECUTOR_SECRET"),
   *     },
   *     schedule: "0 2 * * *",
   *   }),
   * })
   * ```
   *
   * @param runner The id, its context and the factory.
   */
  static registerRemoteRunnerAsync<TArgs = unknown>(
    runner: RegisterRemoteRunnerAsyncOptions<TArgs>,
  ): DynamicModule {
    return remoteRunnerModule(
      "BunJobsModule.registerRemoteRunnerAsync()",
      runner.id,
      runner.context,
      runner.imports ?? [],
      runner.inject ?? [],
      runner.useFactory,
    );
  }

  /**
   * Runs a processor **file** as a worker the module owns: it starts and drains
   * with the others, in any @bunnery/jobs `target`. This is the off-thread path: a
   * `@Process` method can only run in-process, because a function cannot be sent
   * to another thread or process. A queue takes a file or `@Processor` classes,
   * never both, since either would claim the other's jobs.
   *
   * @param worker The queue, the file and its options.
   */
  static registerWorker(worker: RegisterWorkerOptions): DynamicModule {
    const { queue, context } = targetOf(
      { name: worker.queue, context: worker.context },
      "BunJobsModule.registerWorker()",
    );
    return {
      module: BunJobsModule,
      imports: [BunJobsRegistryModule],
      providers: [
        { provide: MODULE_CALL, useValue: crypto.randomUUID() },
        {
          provide: REGISTERED_WORKER,
          useFactory: () =>
            new RegisteredWorker(
              queue,
              context,
              worker.processor,
              worker.options,
            ),
        },
        workerRefProvider(queue, context),
      ],
      exports: [getWorkerToken(queue, context)],
    };
  }

  /**
   * Registers a worker whose attempts run on a remote executor, as
   * `jobs.remoteWorker()` builds it: it claims each job, renews its lease for
   * the whole call and records the outcome, while the executor's handler
   * runs the job. It starts at bootstrap with the others and closes with
   * them; `@InjectWorker(queue)` injects its handle where this is imported.
   *
   * ```ts
   * BunJobsModule.registerRemoteWorker({
   *   queue: "media",
   *   target: { url: "https://media.example.com/jobs", secret },
   *   concurrency: 4,
   * })
   * ```
   *
   * A queue takes one worker: a remote worker beside a `registerWorker` file,
   * `@Processor` classes or a second remote worker would each claim the
   * other's jobs, so each is a `ConfigError` at boot, as is a target that
   * @bunnery/jobs refuses (one with no `secret`, say).
   *
   * @param worker The queue, its context, the target and the worker's options.
   */
  static registerRemoteWorker<TData = unknown, TResult = unknown>(
    worker: RegisterRemoteWorkerOptions<TData, TResult>,
  ): DynamicModule {
    const { queue: name, context: declared, target, ...options } = worker;
    const { queue, context } = targetOf(
      { name, context: declared },
      "BunJobsModule.registerRemoteWorker()",
    );
    return {
      module: BunJobsModule,
      imports: [BunJobsRegistryModule],
      providers: [
        { provide: MODULE_CALL, useValue: crypto.randomUUID() },
        {
          provide: REGISTERED_REMOTE_WORKER,
          useFactory: () =>
            new RegisteredRemoteWorker(queue, context, target, options),
        },
        workerRefProvider(queue, context),
      ],
      exports: [getWorkerToken(queue, context)],
    };
  }

  /**
   * {@link registerRemoteWorker} with the target and the worker's options
   * built by a factory, with injected providers: the secret read from
   * configuration rather than written in the module.
   *
   * ```ts
   * BunJobsModule.registerRemoteWorkerAsync({
   *   queue: "media",
   *   imports: [ConfigModule],
   *   inject: [ConfigService],
   *   useFactory: (config: ConfigService) => ({
   *     target: {
   *       url: config.getOrThrow("MEDIA_EXECUTOR_URL"),
   *       secret: config.getOrThrow("MEDIA_EXECUTOR_SECRET"),
   *     },
   *   }),
   * })
   * ```
   *
   * @param worker The queue, its context and the factory.
   */
  static registerRemoteWorkerAsync<TData = unknown, TResult = unknown>(
    worker: RegisterRemoteWorkerAsyncOptions<TData, TResult>,
  ): DynamicModule {
    const caller = "BunJobsModule.registerRemoteWorkerAsync()";
    const { queue, context } = targetOf(
      { name: worker.queue, context: worker.context },
      caller,
    );
    const made = Symbol(`BUN_JOBS_REMOTE_WORKER_OPTIONS ${queue}`);
    return {
      module: BunJobsModule,
      imports: [BunJobsRegistryModule, ...(worker.imports ?? [])],
      providers: [
        { provide: MODULE_CALL, useValue: crypto.randomUUID() },
        // What the factory returns, a provider of its own: Nest calls it with
        // what `inject` resolved.
        {
          provide: made,
          useFactory: worker.useFactory,
          inject: worker.inject ?? [],
        },
        {
          provide: REGISTERED_REMOTE_WORKER,
          useFactory: (
            value: Omit<
              RegisterRemoteWorkerOptions<TData, TResult>,
              "queue" | "context"
            > | null,
          ) => {
            if (
              typeof value !== "object" ||
              value === null ||
              Array.isArray(value)
            ) {
              throw new ConfigError(
                `${caller}: the factory for queue "${queue}" must return { target, ...options }, not ${value === null ? "null" : Array.isArray(value) ? "an array" : typeof value}`,
                { queue, context },
              );
            }
            const { target, ...options } = value;
            return new RegisteredRemoteWorker(queue, context, target, options);
          },
          inject: [made],
        },
        workerRefProvider(queue, context),
      ],
      exports: [getWorkerToken(queue, context)],
    };
  }
}

Module({})(BunJobsModule);
