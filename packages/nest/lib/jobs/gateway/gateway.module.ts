import type { WorkerGateway } from "@bunnery/jobs/gateway";
import type {
  BeforeApplicationShutdown,
  DynamicModule,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  OnModuleInit,
} from "@nestjs/common";
import type {
  BunJobsGatewayModuleAsyncOptions,
  BunJobsGatewayModuleOptions,
} from "./gateway.interface";
import { Inject, Module } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { BUN_JOBS_GATEWAY, BUN_JOBS_GATEWAY_OPTIONS } from "../tokens";
import { requireGatewayAdapter } from "./gateway.service";

/** The provider of the gateway, read from the options. */
const GATEWAY_PROVIDER = {
  provide: BUN_JOBS_GATEWAY,
  useFactory: (options: BunJobsGatewayModuleOptions): WorkerGateway =>
    options.gateway,
  inject: [BUN_JOBS_GATEWAY_OPTIONS],
};

/**
 * A @bunnery/jobs worker gateway (`createWorkerGateway()`) served by a
 * NestJS application on @bunnery/nest's `BunHttpAdapter`, so remote
 * executors dial the application's own server.
 *
 * Its lifecycle follows `BunJobsApiModule`'s, for the same reasons:
 *
 * - **`onModuleInit`** mounts the router at the gateway's `basePath`, ahead
 *   of the host's not-found handling.
 * - **`onApplicationBootstrap`** attaches the WebSocket route, once
 *   `app.useWebSocketAdapter()` can no longer replace the adapter's
 *   `BunWebSocket`.
 * - **`beforeApplicationShutdown`** closes the gateway while the server is
 *   still up, so the attempts in flight finish over their sessions before
 *   the adapter stops the server.
 * - **`onApplicationShutdown`** closes it again, harmlessly: `close()` is
 *   idempotent.
 */
@Module({})
export class BunJobsGatewayModule
  implements
    OnModuleInit,
    OnApplicationBootstrap,
    BeforeApplicationShutdown,
    OnApplicationShutdown
{
  constructor(
    /** The gateway served. */
    @Inject(BUN_JOBS_GATEWAY) private readonly gateway: WorkerGateway,
    /** The options it was given. */
    @Inject(BUN_JOBS_GATEWAY_OPTIONS)
    private readonly options: BunJobsGatewayModuleOptions,
    /** Where the application's HTTP adapter is found, injected by token. */
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
  ) {}

  /** Serves a gateway made at module definition time. */
  static forRoot(options: BunJobsGatewayModuleOptions): DynamicModule {
    return {
      module: BunJobsGatewayModule,
      providers: [
        { provide: BUN_JOBS_GATEWAY_OPTIONS, useValue: options },
        GATEWAY_PROVIDER,
      ],
      exports: [BUN_JOBS_GATEWAY, BUN_JOBS_GATEWAY_OPTIONS],
    };
  }

  /** Serves a gateway a factory makes, with injection (the `BunJobs` context, the keys from configuration). */
  static forRootAsync<TArgs extends readonly unknown[]>(
    options: BunJobsGatewayModuleAsyncOptions<TArgs>,
  ): DynamicModule {
    return {
      module: BunJobsGatewayModule,
      imports: [...(options.imports ?? [])],
      providers: [
        {
          provide: BUN_JOBS_GATEWAY_OPTIONS,
          useFactory: options.useFactory,
          inject: options.inject ?? [],
        },
        GATEWAY_PROVIDER,
      ],
      exports: [BUN_JOBS_GATEWAY, BUN_JOBS_GATEWAY_OPTIONS],
    };
  }

  /** Mounts the gateway's router under its `basePath`. */
  onModuleInit(): void {
    requireGatewayAdapter(this.adapterHost).use(
      this.gateway.basePath,
      this.gateway.router,
    );
  }

  /** Attaches the WebSocket route, once the WebSocket adapter can no longer be swapped. */
  onApplicationBootstrap(): void {
    if (this.options.attachWebSocket === false) {
      return;
    }
    this.gateway.attach(requireGatewayAdapter(this.adapterHost).getInstance());
  }

  /** Closes the gateway, while the transport is still up. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.gateway.close();
  }

  /** Closes it again, for a host that disposed without the earlier hook. */
  async onApplicationShutdown(): Promise<void> {
    await this.gateway.close();
  }
}
