import type {
  BunJobs,
  BunQueue,
  Job,
  JobDefinitionOptions,
  NameLimits,
  ProcessorContext,
} from "@bunnery/jobs";
import type { Scope } from "@nestjs/common";
import type { OnDenied, OnInvalid } from "../pipeline";
import type { QueueTokenClass, QueueTokenTarget } from "../queueToken";
import { ConfigError } from "@bunnery/common";
import { SetMetadata } from "@nestjs/common";
import {
  DEFINE_JOB_METADATA,
  NEST_ENTRY_PROVIDER_WATERMARK,
  NEST_SCOPE_OPTIONS_METADATA,
  PROCESS_METADATA,
  PROCESSOR_METADATA,
} from "../metadata";
import { isQueueTokenTarget, requireQueueToken } from "../queueToken";
import {
  fieldOf,
  isObjectLike,
  isOptionalObject,
  isOptionalString,
  isString,
  readMetadata,
} from "../../reflection";

/**
 * What `jobs.worker()` takes, without what the module owns (`autorun`: it
 * starts the worker at bootstrap). `schema` and the other checks included.
 */
export type BunJobsWorkerOptions = Omit<
  NonNullable<Parameters<BunJobs["worker"]>[2]>,
  "autorun"
>;

/**
 * What {@link Processor} takes: everything a @bunnery/jobs worker takes, passed
 * through, and where it belongs in Nest. Classes on one queue share one
 * worker, so they must not set different worker options.
 *
 * `target` can only be `"in-process"` here: a `@Process` method cannot be sent
 * to another thread or process. Anything else is a `ConfigError` at boot, and
 * `BunJobsModule.registerWorker` is the path for a processor file.
 */
export interface ProcessorOptions extends BunJobsWorkerOptions {
  /**
   * The Nest scope. `Scope.REQUEST` gives each job a fresh instance, with
   * `REQUEST` being the job (at a cost of tens of microseconds per job). Needs
   * no `@Injectable()` beside it.
   */
  scope?: Scope;
  /** The context's `name`; the default context when left out, or the queue token's. */
  context?: string;
  /**
   * Whether this class's handlers run through the Nest pipeline: guards,
   * interceptors, pipes, filters, parameter decorators. Defaults to the
   * module's, which defaults to `true`. With `false`, each method is called
   * directly as `(job, ctx)`.
   */
  enhancers?: boolean;
  /**
   * What a guard's denial does: `"fail"` (the default) ends the job with a
   * `JobForbiddenError`, no retry, since a retry asks the same guard the same
   * question; `"retry"` retries it like any error, with a backoff that can wait
   * for a feature flag, say.
   */
  onDenied?: OnDenied;
  /**
   * What a failed validation pipe does (a `StandardValidationException`):
   * `"fail"` (the default) ends the job as `UnrecoverableJobError`, its issues
   * kept and the original as `cause`, since a retry sees the same data; `"retry"`
   * retries it like any error. A `BadRequestException` of your own, or Nest's
   * `ValidationPipe`'s, is left alone: `UnrecoverableOn(BadRequestException)` ends
   * those.
   */
  onInvalid?: OnInvalid;
}

/**
 * What {@link Process} takes: limits on one job name, on top of the queue's.
 * **They are stored on the queue, so they apply to every process consuming
 * it.** A name at its limit is skipped, not waited behind. Merged into what is
 * stored at bootstrap: the queue's own limits and every other name stay as
 * they were.
 */
export type ProcessOptions = NameLimits;

/** What {@link DefineJob} takes: a definition's options, and its context. */
export interface DefineJobOptions extends JobDefinitionOptions {
  /** The context's `name`; the default context when left out. */
  context?: string;
  /** The job's schemas, `{ data, result }`, as `jobs.define()` takes them. */
  schema?: NonNullable<Parameters<BunJobs["worker"]>[2]>["schema"];
  /** See {@link ProcessorOptions.enhancers}. */
  enhancers?: boolean;
  /** See {@link ProcessorOptions.onDenied}. */
  onDenied?: OnDenied;
  /** See {@link ProcessorOptions.onInvalid}. */
  onInvalid?: OnInvalid;
}

/**
 * The types a queue token class stands for, read from the `BunQueue` it extends.
 * All four parameters are inferred at once: with `any` for the others, TypeScript
 * infers `never` for the result, on tsc and on `bun check` alike (measured).
 */
type QueueTypes<Q> =
  Q extends QueueTokenClass<BunQueue<infer D, infer R, infer N, infer _T>>
    ? { data: D; result: R; name: N }
    : never;

/** What `add` takes on a queue token class's queue. */
export type QueueJobData<Q> = QueueTypes<Q>["data"];
/** What a job's `returnValue` is on a queue token class's queue. */
export type QueueJobResult<Q> = QueueTypes<Q>["result"];
/** The job names a queue token class declares. */
export type QueueJobName<Q> = QueueTypes<Q>["name"];

/** The options `jobs.defineByName()` takes for a job of these types. */
type ByNameOptions<TData, TResult> = NonNullable<
  Parameters<typeof BunJobs.prototype.defineByName<TData, TResult>>[2]
>;

/** A result schema whose input is `TResult`, as `jobs.defineByName()` takes it. */
type ResultSchema<TResult> = NonNullable<
  NonNullable<ByNameOptions<never, TResult>["schema"]>["result"]
>;

/**
 * What {@link DefineJob} and the plain {@link Process} return: a method
 * decorator that checks the method answers with `TResult`, from the
 * decorator's type argument or its `result` schema, whatever its parameters
 * are. With neither, any method fits, as before.
 */
type ResultCheckedDecorator<TResult> = <
  M extends (...args: never[]) => TResult | Promise<TResult>,
>(
  target: object,
  key: string | symbol,
  descriptor: TypedPropertyDescriptor<M>,
) => void;

/**
 * What the typed form of {@link Process} returns: a decorator whose method must
 * take the queue's job and answer with its result, as `(job, ctx)`. A method
 * written with parameter decorators does not fit, so the two styles stay apart.
 */
export type TypedProcessDecorator<Q> = <
  M extends (
    job: Job<QueueJobData<Q>, QueueJobResult<Q>>,
    ctx: ProcessorContext,
  ) => QueueJobResult<Q> | Promise<QueueJobResult<Q>>,
>(
  target: object,
  key: string | symbol,
  descriptor: TypedPropertyDescriptor<M>,
) => void;

/** What {@link Processor} recorded on a class. */
export interface ProcessorMetadata {
  /** The queue's name. */
  readonly queue: string;
  /** The context's `name`; `undefined` for the default context. */
  readonly context: string | undefined;
  /** The options as given. */
  readonly options: ProcessorOptions;
}

/** What {@link Process} recorded on a method. */
export interface ProcessMetadata {
  /** The job name; `undefined` for the catch-all. */
  readonly name: string | undefined;
  /** The options as given. */
  readonly options: ProcessOptions | undefined;
  /** The queue a typed `@Process(Token, …)` names, to check against the class's. */
  readonly token?: QueueTokenTarget;
}

/** What {@link DefineJob} recorded on a method. */
export interface DefineJobMetadata {
  /** The job name. */
  readonly name: string;
  /** The options as given. */
  readonly options: DefineJobOptions | undefined;
}

/**
 * Marks a provider as consuming a queue: its {@link Process} methods handle
 * the queue's jobs, by name. Each queue in a context gets one @bunnery/jobs worker,
 * shared by every class on it, because a worker claims any job on its queue.
 *
 * ```ts
 * @Processor("emails", { concurrency: 5 })
 * export class EmailService {
 *   constructor(private readonly mailer: Mailer) {}
 *
 *   @Process("welcome")
 *   async welcome(job: Job<Email>, ctx: ProcessorContext) {
 *     return this.mailer.send(job.data.to, ctx.signal);
 *   }
 * }
 * ```
 *
 * Only providers: `@Processor` on a controller is a `ConfigError` at boot.
 *
 * @param queue The queue's name, or its `@QueueToken()` class.
 * @param options See {@link ProcessorOptions}.
 */
export function Processor(
  queue: string | QueueTokenClass,
  options: ProcessorOptions = {},
): ClassDecorator {
  const named =
    typeof queue === "string"
      ? { queue, context: options.context }
      : requireQueueToken(queue, "@Processor()");
  if (options.context !== undefined && options.context !== named.context) {
    throw new ConfigError(
      `@Processor(): the queue token says context ${String(named.context)}, but the options say "${options.context}"`,
    );
  }
  const recorded: ProcessorMetadata = { ...named, options };
  return (target) => {
    Reflect.defineMetadata(PROCESSOR_METADATA, recorded, target);
    Reflect.defineMetadata(NEST_ENTRY_PROVIDER_WATERMARK, true, target);
    if (options.scope !== undefined) {
      Reflect.defineMetadata(
        NEST_SCOPE_OPTIONS_METADATA,
        { scope: options.scope },
        target,
      );
    }
  };
}

/**
 * Marks a method of a {@link Processor} class as the handler of one job name,
 * called as `(job, ctx)`. A bare `@Process()` is the catch-all: every name on
 * this queue that no other method names. A name nobody handles ends the job
 * with no retry, since no retry in this process would find a handler.
 *
 * The typed form takes the `@QueueToken()` class first, and checks the handler's
 * payload, its result and the job name against it at compile time. It requires
 * `(job, ctx)`: a parameter decorator cannot see its parameter's type, so a
 * handler using them gets its safety at run time, from a pipe or a queue schema.
 *
 * ```ts
 * @Processor(EmailsQueue)
 * class EmailProcessor {
 *   @Process(EmailsQueue, "welcome")
 *   welcome(job: Job<Email, string>, ctx: ProcessorContext) { … }
 *
 *   @Process("digest")
 *   digest(@JobData(new StandardSchemaPipe(Digest)) data: Digest) { … }
 * }
 * ```
 *
 * @param queue The queue's token class.
 * @param name The job name; the catch-all when left out.
 * @param options See {@link ProcessOptions}.
 */
export function Process<Q extends QueueTokenClass>(
  queue: Q,
  name?: QueueJobName<Q>,
  options?: ProcessOptions,
): TypedProcessDecorator<Q>;
/**
 * The plain form.
 *
 * @param name The job name; the catch-all when left out.
 * @param options See {@link ProcessOptions}.
 */
export function Process(
  name?: string,
  options?: ProcessOptions,
): MethodDecorator;
/**
 * The plain form with the result it answers with, `@Process<Receipt>("pay")`:
 * the method must answer with `TResult`, whatever its parameters are.
 *
 * @param name The job name; the catch-all when left out.
 * @param options See {@link ProcessOptions}.
 */
export function Process<TResult>(
  name?: string,
  options?: ProcessOptions,
): ResultCheckedDecorator<TResult>;
export function Process(
  first?: string | QueueTokenClass,
  second?: string | ProcessOptions,
  third?: ProcessOptions,
): MethodDecorator {
  const recorded: ProcessMetadata =
    typeof first === "function"
      ? {
          name: typeof second === "string" ? second : undefined,
          options: third,
          token: requireQueueToken(first, "@Process()"),
        }
      : {
          name: first,
          options: typeof second === "object" ? second : undefined,
        };
  return SetMetadata(PROCESS_METADATA, recorded);
}

/**
 * Defines a job on the context's registry from a method of any provider:
 * `jobs.define(name, method, options)` at bootstrap, and `jobs.start()` once,
 * so `jobs.now(name, data)` and the builder check the name and apply the
 * options wherever a job is added from. A name nobody defines stays @bunnery/jobs'
 * retryable `ConfigError`, for a deployment that does define it.
 *
 * @param name The job name.
 * @param options See {@link DefineJobOptions}.
 */
export function DefineJob(
  name: string,
  options?: DefineJobOptions,
): MethodDecorator;
/**
 * {@link DefineJob} with the result the method answers with,
 * `@DefineJob<Receipt>("pay")`: the method must answer with `TResult`,
 * whatever its parameters are, and a `result` schema must take it.
 *
 * @param name The job name.
 * @param options See {@link DefineJobOptions}.
 */
export function DefineJob<TResult>(
  name: string,
  options?: DefineJobOptions & {
    /** The job's schemas; a `result` schema's input is what the method answers with. */
    schema?: { result?: ResultSchema<TResult> };
  },
): ResultCheckedDecorator<TResult>;
export function DefineJob(
  name: string,
  options?: DefineJobOptions,
): MethodDecorator {
  const recorded: DefineJobMetadata = { name, options };
  const record = SetMetadata(DEFINE_JOB_METADATA, recorded);
  return (target, key, descriptor) => {
    Reflect.defineMetadata(
      NEST_ENTRY_PROVIDER_WATERMARK,
      true,
      target.constructor,
    );
    return record(target, key, descriptor);
  };
}

/** What `@Processor()` recorded on a class. */
export function processorOf(target: object): ProcessorMetadata | undefined {
  return readMetadata(isProcessorMetadata, PROCESSOR_METADATA, target);
}

/** Whether `value` is what `@Processor()` stores. */
function isProcessorMetadata(value: unknown): value is ProcessorMetadata {
  return (
    isObjectLike(value) &&
    fieldOf(value, "queue", isString) &&
    fieldOf(value, "context", isOptionalString) &&
    fieldOf(value, "options", isObjectLike)
  );
}

/** Whether `value` is what `@Process()` stores. */
export function isProcessMetadata(value: unknown): value is ProcessMetadata {
  if (!isObjectLike(value)) return false;
  const token = fieldOf(value, "token", (field) => field);
  return (
    fieldOf(value, "name", isOptionalString) &&
    fieldOf(value, "options", isOptionalObject) &&
    (token === undefined || isQueueTokenTarget(token))
  );
}

/** Whether `value` is what `@DefineJob()` stores. */
export function isDefineJobMetadata(
  value: unknown,
): value is DefineJobMetadata {
  return (
    isObjectLike(value) &&
    fieldOf(value, "name", isString) &&
    fieldOf(value, "options", isOptionalObject)
  );
}
