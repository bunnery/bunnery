import type { Thrown } from "@bunnery/common/lib/utils/thrown";
import type { LogValue } from "@bunnery/common";
import type { Job, ProcessorContext } from "@bunnery/jobs";
import type { ExternalContextCreator, ParamsFactory } from "@nestjs/core";
import { UnrecoverableJobError } from "@bunnery/jobs";
import type { ParamData } from "@nestjs/common";
import { ForbiddenException } from "@nestjs/common";
import { StandardValidationException } from "../validation";
import { JobParamType } from "./decorators/params";
import { JobForbiddenError } from "./errors";
import {
  NEST_BODY_PARAMTYPE,
  NEST_FORBIDDEN_MESSAGE,
  NEST_PARAMTYPES_METADATA,
  NEST_ROUTE_ARGS_METADATA,
} from "./metadata";
import {
  fieldOf,
  isList,
  isObjectLike,
  isRouteArg,
  methodOf,
  readMetadata,
  readValue,
  readMetadataRecord,
  requireMethod,
} from "../reflection";

/**
 * The one module that calls Nest's `ExternalContextCreator` (ECC), the seam
 * Nest's maintainer points library authors at. It has no `@publicApi` tag and is
 * not in the docs, so a change to it fails loudly here, and in the conformance
 * tests beside an HTTP route.
 */

/** What `getType()` answers around a job, in guards, interceptors and filters. */
export const BUN_JOBS_CONTEXT_TYPE = "bun-jobs";

/** What a guard's denial does: end the job, or retry it like any error. */
export type OnDenied = "fail" | "retry";

/** What a failed validation pipe does: end the job, or retry it like any error. */
export type OnInvalid = "fail" | "retry";

/** How one handler's failures are read. */
export interface FailurePolicy {
  /** `Class.method`, for messages. */
  readonly label: string;
  /** See {@link OnDenied}. Defaults to `"fail"`. */
  readonly onDenied?: OnDenied;
  /** See {@link OnInvalid}. Defaults to `"fail"`. */
  readonly onInvalid?: OnInvalid;
}

/**
 * What the pipeline reads of a job: a queue's `Job` and a remote handler's
 * `RemoteJob` both have it.
 */
export interface PipelineJob<TData = unknown> {
  /** The job's id. */
  readonly id: string;
  /** The job's name. */
  readonly name: string;
  /** The job's data, as an untyped job's when `TData` is not given. */
  readonly data: TData;
  /** Reports progress. */
  updateProgress: (
    value: Parameters<Job["updateProgress"]>[0],
  ) => Promise<void>;
}

/** What the pipeline reads of an attempt's context: a queue's and a remote handler's both have it. */
export interface PipelineContext {
  /** Aborted when the attempt should stop. */
  readonly signal: AbortSignal;
  /** The attempt, from 1. */
  readonly attempt: number;
  /** The attempt's logger. */
  readonly logger: ProcessorContext["logger"];
}

/** The arguments a handler is called with, which every enhancer sees too. */
type JobArgs = [job: PipelineJob, ctx: PipelineContext];

/**
 * One field of a job's data, for `@JobData("field")`: `undefined` when the
 * data is not an object.
 */
function fieldOfData<TData>(data: TData, field: ParamData): LogValue {
  // `@JobData("field")` names a field; an object names none.
  return isObjectLike(data) && typeof field !== "object"
    ? fieldOf(data, String(field), readValue)
    : undefined;
}

/** How `(job, ctx)` becomes each decorated parameter. */
const jobsParamsFactory: ParamsFactory = {
  exchangeKeyForValue(type: number, data: ParamData, args: JobArgs) {
    const [job, ctx] = args;
    switch (type) {
      case NEST_BODY_PARAMTYPE:
        return data === undefined || data === null
          ? job.data
          : fieldOfData(job.data, data);
      case JobParamType.Id:
        return job.id;
      case JobParamType.Name:
        return job.name;
      case JobParamType.Job:
        return job;
      case JobParamType.Context:
        return ctx;
      case JobParamType.Signal:
        return ctx.signal;
      case JobParamType.Progress:
        return (value: Parameters<Job["updateProgress"]>[0]) =>
          job.updateProgress(value);
      case JobParamType.Logger:
        return ctx.logger;
      case JobParamType.Attempt:
        return ctx.attempt;
      default:
        return undefined;
    }
  },
};

/**
 * Wraps one method in the Nest pipeline.
 *
 * All three options are passed, because they default only as a whole: `{
 * guards: true }` alone silently turns off interceptors and filters. The method
 * is the unbound one on the instance, because `@UseGuards` and `@SetMetadata`
 * are read from the very function given. Global enhancers are copied here, so
 * this runs at bootstrap, after `app.useGlobalGuards()`.
 */
export function buildPipeline<
  TJob extends PipelineJob = Job,
  TContext extends PipelineContext = ProcessorContext,
  TResult = unknown,
>(
  /** Nest's creator. */
  ecc: ExternalContextCreator,
  /** The processor, or a per-job instance. */
  instance: object,
  /** The method's name. */
  method: string,
  /** The job's context id, for a per-job instance. */
  contextId?: Parameters<ExternalContextCreator["create"]>[5],
): (job: TJob, ctx: TContext) => Promise<TResult> {
  return ecc.create(
    instance,
    requireMethod(instance, method, method),
    method,
    NEST_ROUTE_ARGS_METADATA,
    jobsParamsFactory,
    contextId,
    undefined,
    { guards: true, interceptors: true, filters: true },
    BUN_JOBS_CONTEXT_TYPE,
  );
}

/**
 * What a failure of the pipeline means for the job. A guard's denial and a
 * failed validation pipe would otherwise be retried like any error, and a retry
 * asks the same question of the same data. Everything else passes through.
 */
export function mapPipelineFailure(
  /** What the pipeline threw, after the filters. */
  error: Thrown,
  /** The job. */
  job: Pick<PipelineJob, "id" | "name">,
  /** How this handler reads failures. */
  policy: FailurePolicy,
): Thrown {
  if (
    policy.onDenied !== "retry" &&
    error instanceof ForbiddenException &&
    error.message === NEST_FORBIDDEN_MESSAGE
  ) {
    return new JobForbiddenError(
      `${policy.label}: a guard denied job ${job.id} ("${job.name}")`,
      { name: job.name, jobId: job.id },
      { cause: error },
    );
  }
  if (
    policy.onInvalid !== "retry" &&
    error instanceof StandardValidationException
  ) {
    return new UnrecoverableJobError(
      `${policy.label}: job ${job.id} ("${job.name}") cannot run: ${error.message}`,
      { name: job.name, jobId: job.id, issues: error.issues },
      { cause: error },
    );
  }
  return error;
}

/**
 * The positions of a method's parameters that no decorator fills. Once any is
 * decorated, ECC fills only those, and the rest arrive as `null`.
 *
 * @returns The undecorated positions, from 0; none when no parameter is decorated.
 */
export function undecoratedParams(
  /** The class. */
  target: { prototype: object },
  /** The method's name. */
  method: string,
): number[] {
  const decorated = decoratedParams(target, method);
  if (decorated.size === 0) {
    return [];
  }
  const declared = readMetadata(
    isList,
    NEST_PARAMTYPES_METADATA,
    target.prototype,
    { property: method, mismatch: "ignore" },
  );
  const count =
    declared?.length ?? methodOf(target.prototype, method)?.length ?? 0;
  return Array.from({ length: count }, (_, index) => index).filter(
    (index) => !decorated.has(index),
  );
}

/** The positions of a method's parameters that a decorator fills. */
export function decoratedParams(
  /** The class. */
  target: object,
  /** The method's name. */
  method: string,
): Set<number> {
  return new Set(
    readMetadataRecord(isRouteArg, NEST_ROUTE_ARGS_METADATA, target, {
      property: method,
    }).map(({ index }) => index),
  );
}
