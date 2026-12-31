import type { Thrown } from "@bunnery/common/lib/utils/thrown";
import type { LogValue } from "@bunnery/common";
import type { JobsLive, JobsLiveOptions } from "@bunnery/jobs/api/contract";
import type {
  BeforeApplicationShutdown,
  DynamicModule,
  InjectionToken,
  ModuleMetadata,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  OptionalFactoryDependency,
} from "@nestjs/common";
import { connectJobsLive } from "@bunnery/jobs/api/contract";
import { Inject, Logger, Module } from "@nestjs/common";
import {
  DiscoveryModule,
  DiscoveryService,
  MetadataScanner,
} from "@nestjs/core";
import { liveListenersOf } from "./decorators/live";
import {
  fieldOf,
  isClass,
  isMethod,
  isObjectLike,
  methodOf,
  readInstance,
  readValue,
  requireMethod,
} from "../reflection";
import { BUN_JOBS_LIVE, BUN_JOBS_LIVE_OPTIONS } from "./tokens";

/**
 * A client of a jobs API's live events (`connectJobsLive()` of
 * `@bunnery/jobs/api/contract`) as a NestJS module: another service, a
 * worker app or an ops tool watching a jobs API, plain or encrypted.
 *
 * - **`onApplicationBootstrap`** subscribes every `@OnJobsLiveEvent()`
 *   method of a singleton provider, then connects: so the subscriptions go
 *   out with the first connection, and a `resumeFrom` covers them. Until
 *   then the client reads `closed` with no `reason`; a provider may
 *   subscribe or start an `events()` loop on it before, in its constructor
 *   or `onModuleInit`.
 * - **`beforeApplicationShutdown`** closes it, and `onApplicationShutdown`
 *   again, harmlessly, for a host that disposes without the earlier hook.
 */

/** What {@link BunJobsLiveModule.forRoot} accepts: `connectJobsLive()`'s options, and where the client is seen. */
export interface BunJobsLiveModuleOptions extends JobsLiveOptions {
  /** Provide the client to every module, not only those importing this one. Default: `false`. */
  readonly global?: boolean;
}

/** What {@link BunJobsLiveModule.forRootAsync} accepts. */
export interface BunJobsLiveModuleAsyncOptions extends Pick<
  ModuleMetadata,
  "imports"
> {
  /** Providers injected into {@link useFactory}. */
  readonly inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Builds `connectJobsLive()`'s options, with whatever {@link inject} resolved: a token from `ConfigService`, say. */
  readonly useFactory: (
    ...args: never[]
  ) => JobsLiveOptions | Promise<JobsLiveOptions>;
  /** {@link BunJobsLiveModuleOptions.global}; here because it shapes the module, ahead of the factory's answer. */
  readonly global?: boolean;
}

/** Injects `BunJobsLiveModule`'s `JobsLive` client. */
export const InjectJobsLive = () => Inject(BUN_JOBS_LIVE);

/** The client, made unconnected: the module connects it at bootstrap. */
const liveProvider = {
  provide: BUN_JOBS_LIVE,
  useFactory: ({
    global: _global,
    ...options
  }: BunJobsLiveModuleOptions): JobsLive =>
    connectJobsLive({
      ...options,
      "~internals": { ...options["~internals"], deferStart: true },
    }),
  inject: [BUN_JOBS_LIVE_OPTIONS],
};

/** A provider as Nest's discovery gives it. */
type ProviderWrapper = ReturnType<DiscoveryService["getProviders"]>[number];

@Module({ imports: [DiscoveryModule] })
export class BunJobsLiveModule
  implements
    OnApplicationBootstrap,
    BeforeApplicationShutdown,
    OnApplicationShutdown
{
  readonly #logger = new Logger("BunJobsLiveModule");

  constructor(
    /** The client. */
    @Inject(BUN_JOBS_LIVE) private readonly live: JobsLive,
    /** Where the decorated methods are found. */
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
  ) {}

  /** Registers the client with options known at module definition time. */
  static forRoot(options: BunJobsLiveModuleOptions): DynamicModule {
    return {
      module: BunJobsLiveModule,
      global: options.global === true,
      providers: [
        { provide: BUN_JOBS_LIVE_OPTIONS, useValue: options },
        liveProvider,
      ],
      exports: [BUN_JOBS_LIVE],
    };
  }

  /** Registers the client with options built by a factory, with injection. */
  static forRootAsync(options: BunJobsLiveModuleAsyncOptions): DynamicModule {
    return {
      module: BunJobsLiveModule,
      global: options.global === true,
      imports: [...(options.imports ?? [])],
      providers: [
        {
          provide: BUN_JOBS_LIVE_OPTIONS,
          useFactory: options.useFactory,
          inject: options.inject ?? [],
        },
        liveProvider,
      ],
      exports: [BUN_JOBS_LIVE],
    };
  }

  /** Subscribes the decorated methods, then connects. */
  onApplicationBootstrap(): void {
    const problems: string[] = [];
    const scanner = new MetadataScanner();
    for (const wrapper of this.discovery.getControllers())
      for (const name of this.#decorated(scanner, wrapper))
        problems.push(
          `${this.#className(wrapper)}.${name}: @OnJobsLiveEvent() needs a provider, not a controller`,
        );
    for (const wrapper of this.discovery.getProviders()) {
      const names = this.#decorated(scanner, wrapper);
      if (names.length === 0) continue;
      if (wrapper.isTransient || !wrapper.isDependencyTreeStatic()) {
        for (const name of names)
          problems.push(
            `${this.#className(wrapper)}.${name}: @OnJobsLiveEvent() needs a singleton provider; this one is request-scoped or transient`,
          );
        continue;
      }
      const instance = readInstance(wrapper.instance, this.#className(wrapper));
      for (const name of names) this.#subscribe(instance, name, wrapper);
    }
    if (problems.length > 0)
      throw new Error(`BunJobsLiveModule:\n- ${problems.join("\n- ")}`);
    this.live.open();
  }

  /** Closes the client, while the application is still up. */
  beforeApplicationShutdown(): void {
    this.live.close();
  }

  /** Closes it again, for a host that disposed without the earlier hook. */
  onApplicationShutdown(): void {
    this.live.close();
  }

  /** The names of a class's methods that carry `@OnJobsLiveEvent()`. */
  #decorated(scanner: MetadataScanner, wrapper: ProviderWrapper): string[] {
    const instance = fieldOf(wrapper, "instance", (field) => field);
    const metatype = fieldOf(wrapper, "metatype", (field) => field);
    const prototype: LogValue =
      instance === null || instance === undefined
        ? isClass(metatype)
          ? fieldOf(metatype, "prototype", readValue)
          : undefined
        : isObjectLike(instance)
          ? Reflect.getPrototypeOf(instance)
          : undefined;
    if (!isObjectLike(prototype)) return [];
    return scanner.getAllMethodNames(prototype).filter((name) => {
      const method = methodOf(prototype, name);
      return method !== undefined && liveListenersOf(method).length > 0;
    });
  }

  /** Subscribes one method to each set of channels it was decorated with. */
  #subscribe(instance: object, name: string, wrapper: ProviderWrapper): void {
    const label = `${this.#className(wrapper)}.${name}`;
    const failed = (type: string, error: Thrown) =>
      this.#logger.error(
        `${label} failed on a ${type} event: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    const method = requireMethod(instance, name, label);
    for (const { channels, events } of liveListenersOf(method))
      this.live.subscribe(channels, {
        ...(events ? { events } : {}),
        onEvent: (event) => {
          try {
            const result = method.call(instance, event);
            if (result instanceof Promise)
              result.catch((error: unknown) => failed(event.type, error));
          } catch (error) {
            failed(event.type, error);
          }
        },
        onGap: (gap) =>
          this.#logger.warn(
            `${label}: events on ${channels.join(", ")} may be missing (${gap.reason}); read the state again`,
          ),
        onRejected: (rejected) => {
          for (const { channel, code } of rejected)
            this.#logger.warn(
              `${label}: the server refused ${channel} (${code})`,
            );
        },
      });
  }

  /** A provider's class name, for messages. */
  #className(wrapper: ProviderWrapper): string {
    const constructor = isObjectLike(wrapper.instance)
      ? fieldOf(wrapper.instance, "constructor", (field) => field)
      : undefined;
    return isMethod(constructor)
      ? constructor.name
      : String(wrapper.name ?? "provider");
  }
}
