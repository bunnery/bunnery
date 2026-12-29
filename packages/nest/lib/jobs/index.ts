/**
 * `@bunnery/nest/jobs` — @bunnery/jobs in NestJS: the context and its
 * queues as a module (`BunJobsModule`, `@InjectQueue`, `@QueueToken`), methods
 * as workers (`@Processor`, `@Process`, `@DefineJob`), and the management API
 * as another module (`BunJobsApiModule`), and a client of a jobs API's live
 * events (`BunJobsLiveModule`, `@OnJobsLiveEvent`).
 *
 * This subpath, and only this subpath, depends on `@bunnery/jobs`
 * (an optional peer). The package barrel never reaches it, so a Nest app
 * without @bunnery/jobs neither compiles nor loads a line of it.
 *
 * ```ts
 * import { BunJobsApiModule } from "@bunnery/nest/jobs";
 *
 * @Module({
 *   imports: [
 *     BunJobsApiModule.forRootAsync({
 *       inject: [BunJobs, AuthService],
 *       useFactory: (jobs: BunJobs, auth: AuthService) => ({
 *         jobs,
 *         basePath: "/admin/jobs",
 *         authorize: (req, context) => auth.can(req, context),
 *       }),
 *     }),
 *   ],
 * })
 * export class AppModule {}
 * ```
 */

export {
  BunJobsApiModule,
  type BunJobsApiModuleAsyncOptions,
  type BunJobsApiModuleOptions,
  InjectJobsApi,
} from "./BunJobsApiModule";
export {
  BunJobsLiveModule,
  type BunJobsLiveModuleAsyncOptions,
  type BunJobsLiveModuleOptions,
  InjectJobsLive,
} from "./BunJobsLiveModule";
export { guardsAuthorize, jobsApiContextOf } from "./guardsAuthorize";
export type {
  GuardsAuthorize,
  GuardsAuthorizeGuard,
  GuardsAuthorizeOptions,
  GuardsAuthorizePolicy,
} from "./guardsAuthorize";
export {
  type BunJobsBorrowOptions,
  type BunJobsBuildOptions,
  type BunJobsContextOptions,
  BunJobsModule,
  type BunJobsModuleAsyncOptions,
  type BunJobsModuleContextOptions,
  type BunJobsModuleOptions,
  type BunJobsOptionsFactory,
  type BunJobsRunOptions,
  type RegisterQueueAsyncOptions,
  type RegisterQueueOptions,
  type RegisterRemoteRunnerAsyncOptions,
  type RegisterRemoteRunnerOptions,
  type RegisterRemoteWorkerAsyncOptions,
  type RegisterRemoteWorkerOptions,
  type RegisterRunnerOptions,
  type RegisterWorkerOptions,
} from "./BunJobsModule";
export {
  type BunJobsWorkerOptions,
  DefineJob,
  type DefineJobOptions,
  Process,
  type ProcessOptions,
  Processor,
  type ProcessorOptions,
  type QueueJobData,
  type QueueJobName,
  type QueueJobResult,
  type TypedProcessDecorator,
} from "./decorators/consumer";
export {
  OnJobsLiveEvent,
  type OnJobsLiveEventOptions,
} from "./decorators/live";
export {
  CurrentJob,
  JobAttempt,
  JobContext,
  JobData,
  type JobDataOptions,
  JobId,
  JobLogger,
  JobName,
  type JobPipe,
  JobProgress,
  type JobProgressFn,
  JobSignal,
} from "./decorators/params";
export {
  Cron,
  type CronOptions,
  Every,
  type EveryOptions,
  type ScheduleOptions,
} from "./decorators/schedule";
export {
  BunRemoteExecutorHost,
  BunRemoteExecutorModule,
  type BunRemoteExecutorModuleAsyncOptions,
  type BunRemoteExecutorModuleOptions,
  RemoteHandler,
  type RemoteHandlerOptions,
} from "./BunRemoteExecutorModule";
export { JobForbiddenError } from "./errors";
export {
  BunJobsExecutionContext,
  type BunJobsContextType,
  isBunJobsContext,
} from "./executionContext";
export { BaseJobExceptionFilter, UnrecoverableOn } from "./filters";
export { JobLoggingInterceptor } from "./interceptors";
export { createProcessorContext } from "./processorContext";
export {
  runSummonedApplication,
  type RunSummonedApplicationOptions,
} from "./runSummonedApplication";
export type { OnDenied, OnInvalid } from "./pipeline";
export {
  type JobsEventKind,
  type JobsEventOf,
  type OnEventOptions,
  OnJobsEvent,
  type OnJobsEventOptions,
  OnQueueEvent,
  OnRunnerEvent,
  OnWorkerEvent,
  type TypedListenerDecorator,
} from "./decorators/events";
export {
  InjectBunJobs,
  InjectJobsNotifier,
  InjectQueue,
  InjectRunner,
  InjectSummonController,
  InjectWorker,
  InjectWorkerGateway,
} from "./decorators/inject";
export type {
  BunJobsGatewayModuleAsyncOptions,
  BunJobsGatewayModuleOptions,
} from "./gateway/gateway.interface";
export { BunJobsGatewayModule } from "./gateway/gateway.module";
export type { BunJobsShutdownOptions } from "./explorer";
export { isBunJob } from "./isBunJob";
export { JobsHost } from "./JobsHost";
export { BunJobsLifecycle, WorkerRef } from "./lifecycle";
export { QueueToken, type QueueTokenClass } from "./queueToken";
export type { BunJobsQueueOptions } from "./registry";
export {
  BUN_JOBS_API,
  BUN_JOBS_API_OPTIONS,
  BUN_JOBS_GATEWAY,
  BUN_JOBS_GATEWAY_OPTIONS,
  getBunJobsToken,
  getJobsNotifierToken,
  getQueueToken,
  getRunnerToken,
  getSummonControllerToken,
  getWorkerToken,
} from "./tokens";

/**
 * The @bunnery/jobs types this module's surface is written in, re-exported so a
 * consumer can name them without reaching for `@bunnery/jobs` itself
 * — and so TypeScript's declaration emit never raises TS2742 for a type it
 * cannot name.
 */
export type {
  BunJobsOptions,
  BunQueueEvents,
  BunQueueOptions,
  BunQueueWorker,
  BunQueueWorkerEvents,
  BunRunner,
  BunRunnerEvents,
  BunRunnerOptions,
  DriverEvent,
  Job,
  JobDefinitionOptions,
  JobsNotifier,
  JobsNotifierOptions,
  JobsApi,
  JobsApiAction,
  JobsApiAuthorize,
  JobsApiConfig,
  NameLimits,
  ProcessorContext,
  RunSummonedOptions,
  SummonController,
  SummonedExit,
  SummonPolicy,
} from "@bunnery/jobs";
/** The worker gateway's types, which `BunJobsGatewayModule`'s surface is written in. */
export type {
  WorkerGateway,
  WorkerGatewayOptions,
} from "@bunnery/jobs/gateway";
/** The live client's types, which `BunJobsLiveModule`'s surface is written in. */
export type {
  EventName,
  EventWire,
  JobsLive,
  JobsLiveOptions,
} from "@bunnery/jobs/api/contract";
export type { BunJobsModuleContext } from "./moduleContext";
