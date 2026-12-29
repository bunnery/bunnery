import type { WorkerGateway } from "@bunnery/jobs/gateway";
import type {
  InjectionToken,
  ModuleMetadata,
  OptionalFactoryDependency,
} from "@nestjs/common";

/** What `BunJobsGatewayModule.forRoot()` accepts. */
export interface BunJobsGatewayModuleOptions {
  /**
   * The worker gateway to serve, from `createWorkerGateway()`. The module
   * mounts its router at its `basePath`, attaches its WebSocket route, and
   * closes it when the application shuts down.
   */
  gateway: WorkerGateway;
  /**
   * Attach the gateway's WebSocket route to the Nest adapter's
   * `BunWebSocket` at bootstrap. Default `true`. With `false` the router is
   * mounted and no executor can dial in until the application calls
   * `gateway.attach()` itself.
   */
  attachWebSocket?: boolean;
}

/**
 * What `BunJobsGatewayModule.forRootAsync()` accepts.
 *
 * @typeParam TArgs What {@link inject} resolves to, in order: the factory's
 *   parameters. Inferred from `useFactory`.
 */
export interface BunJobsGatewayModuleAsyncOptions<
  TArgs extends readonly unknown[] = readonly never[],
> extends Pick<ModuleMetadata, "imports"> {
  /** Providers injected into {@link useFactory}, in the order of its parameters. */
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Builds the options, with whatever {@link inject} resolved. */
  useFactory: (
    ...args: TArgs
  ) => BunJobsGatewayModuleOptions | Promise<BunJobsGatewayModuleOptions>;
}
