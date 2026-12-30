import type { BunRequest, LoggerLike } from "@bunnery/common";
import type {
  JobsApiAuthorizeContext,
  JobsApiAuthorizeResult,
} from "@bunnery/jobs";
import type { CanActivate, ExecutionContext, Type } from "@nestjs/common";
import type { ModuleRef } from "@nestjs/core";
import type { Thrown } from "@bunnery/common/lib/utils/thrown";
import { ConfigError, resolveLogger } from "@bunnery/common";
import { Logger, Scope } from "@nestjs/common";
import { ContextIdFactory } from "@nestjs/core";
import { isObservable, lastValueFrom } from "rxjs";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import {
  fieldOf,
  isObjectLike,
  methodOf,
  readObject,
  requireMethod,
} from "../reflection";

/** A guard, as `@UseGuards` takes one: a class, or an instance. */
export type GuardsAuthorizeGuard = Type<CanActivate> | CanActivate;

/**
 * The class `getClass()` answers, whose methods `getHandler()` answers: `read` for what
 * changes nothing, `mutate` for what does. Metadata on them, `@Roles(...)` say, is what a
 * `Reflector` reads, since the API's routes have no handler of their own to carry it.
 */
export type GuardsAuthorizePolicy = Type<{
  /** Stands for an action that changes nothing. Never called. */
  read: () => void;
  /** Stands for an action that changes state. Never called. */
  mutate: () => void;
}>;

/** What {@link guardsAuthorize} accepts. */
export interface GuardsAuthorizeOptions {
  /** Which policy class the guards see. Defaults to one with no metadata. */
  policy?: GuardsAuthorizePolicy;
  /**
   * Where a guard's unexpected failure is logged, since the caller is told nothing of it.
   * Defaults to Nest's `Logger`.
   */
  logger?: LoggerLike;
}

/**
 * What {@link guardsAuthorize} builds. It takes any context object, so one value fits the
 * API's `authorize` and the jobs UI's, which are told different things.
 */
export type GuardsAuthorize = (
  req: BunRequest,
  context: object,
) => Promise<JobsApiAuthorizeResult>;

/** The policy when none is given. */
class JobsApiPolicy {
  /** Stands for an action that changes nothing. */
  read(): void {}

  /** Stands for an action that changes state. */
  mutate(): void {}
}

/** What each execution context was built for, which {@link jobsApiContextOf} reads. */
const AUTHORIZE_CONTEXTS = new WeakMap<ExecutionContext, object>();

/**
 * What `authorize` was told about the decision a guard is making: the action, whether it
 * mutates, its queue, job, transport and channel.
 *
 * A guard on the jobs UI reads the UI's `{ asset, path }` the same way, typed by the caller:
 * `jobsApiContextOf<JobsUiAuthorizeContext>(context)`.
 *
 * @typeParam T What it was told. Defaults to the API's context.
 * @param context The `ExecutionContext` the guard was given.
 * @returns What it was told, or `undefined` when {@link guardsAuthorize} did not build this
 * context, so one guard can also sit on a controller.
 */
export function jobsApiContextOf<T = JobsApiAuthorizeContext>(
  context: ExecutionContext,
): T | undefined {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- what authorize was told, in the type the caller names: the API's context by default, the jobs UI's { asset, path } when its guard says so
  return AUTHORIZE_CONTEXTS.get(context) as T | undefined;
}

/**
 * A context of type `"http"`: Nest's own `ExecutionContextHost` over `[req]`, which
 * refuses to be read as an rpc or ws context, so a guard written for one fails closed.
 */
class AuthorizeContext extends ExecutionContextHost {
  /** Throws: this context is http. */
  override switchToRpc(): never {
    throw new Error("guardsAuthorize: this context is http, not rpc");
  }

  /** Throws: this context is http. */
  override switchToWs(): never {
    throw new Error("guardsAuthorize: this context is http, not ws");
  }
}

/** The context a guard is given, with what it decides on. */
function executionContextFor(
  req: BunRequest,
  told: object,
  policy: GuardsAuthorizePolicy,
): ExecutionContext {
  const prototype = fieldOf(policy, "prototype", readObject) ?? {};
  const name = fieldOf(told, "mutation", (field) => field === true)
    ? "mutate"
    : "read";
  const handler = requireMethod(prototype, name, `${policy.name}.${name}`);
  const context = new AuthorizeContext(
    [req, undefined, undefined],
    policy,
    handler,
  );
  AUTHORIZE_CONTEXTS.set(context, told);
  return context;
}

/** The instance to ask: a provider's, a request's, or one built for this `authorize`. */
async function guardFor(
  moduleRef: ModuleRef,
  guard: GuardsAuthorizeGuard,
  req: BunRequest,
  built: Map<Type<CanActivate>, Promise<CanActivate>>,
): Promise<CanActivate> {
  if (typeof guard !== "function") {
    return guard;
  }
  let scope: Scope | undefined;
  try {
    ({ scope } = moduleRef.introspect(guard));
  } catch {
    // Not a provider: built once with DI, as `@UseGuards` builds a class it is given.
    let instance = built.get(guard);
    if (instance === undefined) {
      instance = moduleRef.create(guard);
      built.set(guard, instance);
      instance.catch(() => built.delete(guard));
    }
    return await instance;
  }
  if (scope === undefined || scope === Scope.DEFAULT) {
    return moduleRef.get(guard, { strict: false });
  }
  const contextId = ContextIdFactory.getByRequest(req);
  moduleRef.registerRequestByContextId(req, contextId);
  return await moduleRef.resolve(guard, contextId, { strict: false });
}

/** A refusal's message, when it has a non-empty one. */
function reasonOf(exception: object | undefined): string | undefined {
  const message =
    exception === undefined
      ? undefined
      : fieldOf(exception, "message", (field) => field);
  return typeof message === "string" && message !== "" ? message : undefined;
}

/** A failed guard as a denial. Nothing thrown can get past this as an allow, or a 500. */
function denialOf(
  error: Thrown,
  logger: ReturnType<typeof resolveLogger>,
): JobsApiAuthorizeResult {
  const exception = isObjectLike(error) ? error : undefined;
  const getStatus =
    exception === undefined ? undefined : methodOf(exception, "getStatus");
  const status = getStatus?.call(exception);
  if (typeof status !== "number" || status >= 500) {
    // Not a refusal but a failure, whose message may hold anything: the caller is not told.
    logger.error("A guard failed while deciding jobs API access: denied", {
      error,
    });
    return { allow: false, status: 403 };
  }
  return {
    allow: false,
    status: status === 401 ? 401 : 403,
    ...(reasonOf(exception) === undefined
      ? {}
      : { reason: reasonOf(exception) }),
  };
}

/**
 * An `authorize` built from Nest guards, for `BunJobsApiModule` and the jobs UI. The API's
 * routes are a router mounted on the adapter, not controllers, so Nest's pipeline never runs
 * for them; calling the guards from `authorize` covers each HTTP request and each WebSocket
 * channel, which no HTTP guard chain would.
 *
 * ```ts
 * BunJobsApiModule.forRootAsync({
 *   inject: [ModuleRef],
 *   useFactory: (moduleRef: ModuleRef) => ({
 *     basePath: "/admin/jobs",
 *     authorize: guardsAuthorize(moduleRef, [SessionGuard, JobsRolesGuard]),
 *   }),
 * });
 * ```
 *
 * Every guard must allow, in order, and the first that does not ends it. It fails closed:
 *
 * - `UnauthorizedException` is a 401; `false`, nothing, `ForbiddenException` and any other
 *   4xx exception a 403. An exception's message reaches the caller, as it does from a
 *   controller's guard.
 * - **Anything else a guard throws, rejects or fails with is a 403 too**, on both transports:
 *   it is logged, and the caller is told nothing of it.
 * - An empty list is refused at once, since it would allow everyone.
 *
 * Each guard is given a context of type `"http"`, even for a WebSocket channel, whose request
 * is the upgrade's: `switchToHttp().getRequest()` is the `BunRequest`. There is no response,
 * so `getResponse()` is `undefined`. `getHandler()` and `getClass()` are the `policy`, and
 * {@link jobsApiContextOf} says what is being decided.
 *
 * @param moduleRef Where a guard class is found or built.
 * @param guards The guards, as `@UseGuards` takes them.
 * @param options The `policy` and `logger`.
 * @returns The `authorize`.
 * @throws ConfigError on an empty list, or a `policy` without `read` and `mutate`.
 */
export function guardsAuthorize(
  moduleRef: ModuleRef,
  guards: readonly GuardsAuthorizeGuard[],
  options: GuardsAuthorizeOptions = {},
): GuardsAuthorize {
  if (guards.length === 0) {
    throw new ConfigError(
      "guardsAuthorize: give at least one guard, since an empty list would allow everyone",
    );
  }
  const policy: GuardsAuthorizePolicy = options.policy ?? JobsApiPolicy;
  const prototype = fieldOf(policy, "prototype", readObject);
  if (
    prototype === undefined ||
    methodOf(prototype, "read") === undefined ||
    methodOf(prototype, "mutate") === undefined
  ) {
    throw new ConfigError(
      "guardsAuthorize: a policy is a class with the methods read and mutate",
      { policy: policy.name },
    );
  }
  const logger = resolveLogger(options.logger ?? new Logger("BunJobsApi"));
  const built = new Map<Type<CanActivate>, Promise<CanActivate>>();
  return async (req, told) => {
    try {
      const context = executionContextFor(req, told, policy);
      for (const guard of guards) {
        const instance = await guardFor(moduleRef, guard, req, built);
        const answer = instance.canActivate(context);
        const allowed = isObservable(answer)
          ? await lastValueFrom(answer)
          : await answer;
        if (!allowed) {
          return { allow: false, status: 403 };
        }
      }
      return true;
    } catch (error) {
      return denialOf(error, logger);
    }
  };
}
