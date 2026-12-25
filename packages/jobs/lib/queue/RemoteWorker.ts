/**
 * `RemoteWorker`: a worker whose attempts run on a remote executor.
 */

import type { RemoteEndpointTarget } from "./endpoint/target";
import type { WorkerValidationOptions } from "./jobSchema";
import type { BunQueueWorkerOptions } from "./types";
import { BunQueueWorker } from "./BunQueueWorker";
import { REMOTE_PROCESSOR } from "./endpoint/target";

/**
 * A {@link RemoteWorker}'s options: a worker's, except `target`, which the
 * endpoint is.
 */
export type RemoteWorkerOptions<TData = unknown, TResult = unknown> = Omit<
  BunQueueWorkerOptions,
  "target"
> &
  WorkerValidationOptions<TData, TResult>;

/**
 * A worker whose attempts run on a remote executor: it claims each job,
 * renews its lease for the whole call and records how it ended, while the
 * executor's handler runs it. The executor is served by
 * `createRemoteExecutor()` from `@bunnery/jobs/remote`, on a serverless
 * platform, a container service or any other process that can answer HTTP,
 * and needs no access to the queue's store.
 *
 * Exactly a {@link BunQueueWorker} with `target: { kind: "endpoint", … }`:
 * pause, stop, the Workers page, schemas and events all behave as for any
 * worker. It takes no processor, since the executor's handlers run the jobs.
 *
 * ```ts
 * const worker = jobs.remoteWorker("media", {
 *   url: "https://media.example.com/jobs",
 *   secret: process.env.MEDIA_EXECUTOR_SECRET!,
 * });
 * await worker.run();
 * ```
 *
 * A handler that runs remotely must be idempotent: a lost answer is sent
 * again with the same idempotency key, and an executor that kept its record
 * answers from it, but one that did not runs the job again.
 */
export class RemoteWorker<
  TData = unknown,
  TResult = unknown,
> extends BunQueueWorker<TData, TResult> {
  constructor(
    /** The queue to consume. */
    queueName: string,
    /** The remote executor the attempts run on: a {@link RemoteEndpointTarget}, its `kind` optional. */
    endpoint: Omit<RemoteEndpointTarget, "kind"> & { kind?: "endpoint" },
    /** The worker's options, as `BunQueueWorker` takes them, without `target`. */
    options: RemoteWorkerOptions<TData, TResult>,
  ) {
    super(queueName, REMOTE_PROCESSOR, {
      ...options,
      target: { ...endpoint, kind: "endpoint" },
    });
  }
}
