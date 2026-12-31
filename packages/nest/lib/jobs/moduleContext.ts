/**
 * `BunJobsModuleContext`: what `BunJobsModule` calls on a `BunJobs` context,
 * as a structural view a context of any job map fits.
 */
import type {
  BunJobs,
  BunQueue,
  BunQueueWorker,
  JobProcessor,
} from "@bunnery/jobs";
import type { BunJobsQueueOptions } from "./registry";

/**
 * The members of a `BunJobs` context `BunJobsModule` calls, its explorer and
 * registry, the health indicator and the testing helpers included. A
 * `BunJobs` of any job map, `new BunJobs<AppJobs>(…)` or a class extending
 * one, fits it as it is: none of these members takes the map's job types,
 * and the module registers `@DefineJob` handlers with `defineByName()`,
 * whose data is `unknown` and checked by the job's schema.
 */
export interface BunJobsModuleContext {
  /** The namespace everything in the context belongs to. */
  readonly namespace: BunJobs["namespace"];
  /** The context's driver: the health indicator pings it. */
  readonly driver: BunJobs["driver"];
  /** The context's runners, for runner event listeners. */
  readonly runners: BunJobs["runners"];
  /** The queue `name`, created with `options` on first use. */
  readonly queue: <TData, TResult>(
    name: string,
    options?: BunJobsQueueOptions<TData, TResult>,
  ) => BunQueue<TData, TResult>;
  /** Every queue the backend knows in the namespace. */
  readonly listQueues: BunJobs["listQueues"];
  /** A started notifier over the context's driver. */
  readonly notifier: BunJobs["notifier"];
  /** A worker of a queue, for a `@Processor` class or a processor file. */
  readonly worker: BunJobs["worker"];
  /** A worker that runs each job on a remote executor. */
  readonly remoteWorker: BunJobs["remoteWorker"];
  /** A runner, for `registerRunner()`. */
  readonly runner: BunJobs["runner"];
  /** A runner on a remote executor, for `registerRemoteRunner()`. */
  readonly remoteRunner: BunJobs["remoteRunner"];
  /** A queue's summon controller, built with `policy` the first time. */
  readonly summonController: BunJobs["summonController"];
  /** Defines a `@DefineJob` handler by its name, which the module learns at run time. */
  readonly defineByName: <TData, TResult>(
    name: string,
    handler: JobProcessor<TData, TResult>,
    options?: Parameters<
      typeof BunJobs.prototype.defineByName<TData, TResult>
    >[2],
  ) => void;
  /**
   * Starts the registry worker that runs the defined jobs. The module only
   * runs, stops and closes it and reads its state, none of which takes the
   * jobs' types.
   */
  readonly start: (
    options?: Parameters<BunJobs["start"]>[0],
  ) => Promise<
    Pick<
      BunQueueWorker,
      "queueName" | "isRunning" | "state" | "start" | "stop" | "close"
    >
  >;
  /** Closes the context, when the module built it. */
  readonly close: BunJobs["close"];
}
