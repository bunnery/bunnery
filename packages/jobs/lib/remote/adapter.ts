import type { RemoteExecutor, RemoteExecutorOptions } from "./executor/types";
import { ConfigError } from "../shared/errors";
import { createRemoteExecutorWith } from "./executor/executor";
import { subtleHmacSha256 } from "./mac";

/**
 * The runtime adapter kit: how a platform's native invocation (a Lambda
 * event, a Worker's `fetch(request, env, ctx)`, an Azure trigger) reaches
 * the protocol's `Request → Response` executor and goes back. Browser-safe:
 * it imports nothing platform-specific, so an adapter built on it bundles
 * for any runtime.
 */

/** The runtime adapter API version, `"major.minor"`. Independent of the wire protocol's. */
export const RUNTIME_ADAPTER_API = "0.1" as const;

/** A `"major.minor"` version, strictly. */
const API_VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** Semver, as far as an adapter's version needs: `major.minor.patch` and an optional suffix. */
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/;

/**
 * What a platform needs to run the executor: how its arguments become a
 * `Request` and a `Response` becomes its result. `TArgs` is what the
 * platform calls the handler with, `TResult` what it expects back, and
 * `TEnv` the per-invocation environment the executor's options may be read
 * from: what `env` returns, `undefined` without one.
 */
export interface RuntimeAdapterDefinition<
  TArgs extends unknown[],
  TResult,
  TEnv = undefined,
> {
  /** The adapter's name, e.g. `"@acme/bun-jobs-provider-acme/runtime"`. Reported as the handshake's `runtime`. */
  readonly name: string;
  /** Its version, semver. Reported as the handshake's `sdk`, after the name. */
  readonly version: string;
  /** The `RUNTIME_ADAPTER_API` it was written against. A different major is refused. */
  readonly apiVersion: string;
  /**
   * Builds a standard `Request` from the platform's arguments. It must hand
   * over the body's bytes exactly as sent, never a parsed and re-serialised
   * body: the signature is over those bytes.
   */
  readonly toRequest: (...args: TArgs) => Request | Promise<Request>;
  /** Turns the executor's `Response` into what the platform expects back. */
  readonly fromResponse: (
    response: Response,
    ...args: TArgs
  ) => TResult | Promise<TResult>;
  /** Reads the invocation's environment (a Worker's `env`), when options are a function of it. */
  readonly env?: (...args: TArgs) => TEnv;
  /**
   * Hands the platform a promise to keep the invocation alive until it
   * settles, where it can (`ctx.waitUntil`): the adapter passes the whole
   * invocation's work, the response's body included.
   */
  readonly waitUntil?: <TSettled>(
    promise: Promise<TSettled>,
    ...args: TArgs
  ) => void;
  /** The platform's real ceiling on one invocation, in ms. The handshake never advertises more. */
  readonly maxDurationMs?: number;
  /** The platform's real ceiling on a request body, in bytes. The handshake never advertises more. */
  readonly maxBodyBytes?: number;
  /**
   * Whether the platform passes a response on as it is written. Defaults to
   * `true`. Set `false` for one that buffers each response whole (an
   * AWS Lambda function URL in its default mode): the handshake then
   * advertises no progress stream, so a worker never waits on frames that
   * arrive only at the end, and an invoke is answered whole.
   */
  readonly streaming?: boolean;
}

/**
 * The options that may be read from the invocation's environment one by
 * one, as a function of it (`secret: (env) => env.BUN_JOBS_SECRET`): those
 * whose own value is never a function, so the two cannot be confused.
 */
export const ENV_OPTION_KEYS = [
  "secret",
  "name",
  "maxBatch",
  "maxDurationMs",
  "maxBodyBytes",
  "maxConcurrency",
  "idempotencyTtl",
  "store",
  "nonces",
  "heartbeatMs",
] as const;

/** One of {@link ENV_OPTION_KEYS}. */
type EnvOptionKey = (typeof ENV_OPTION_KEYS)[number];

/** A value given as it is, or as a function of the environment. */
export type EnvValued<TEnv, T> = T | ((env: TEnv) => T);

/** The executor's options with each of {@link ENV_OPTION_KEYS} given as it is or as a function of the environment. */
export type RuntimeAdapterFieldOptions<TEnv> = Omit<
  RemoteExecutorOptions,
  EnvOptionKey
> & {
  /** The shared secret, or a function of the environment returning it. */
  secret: EnvValued<TEnv, RemoteExecutorOptions["secret"]>;
} & {
  [K in Exclude<EnvOptionKey, "secret">]?: EnvValued<
    TEnv,
    RemoteExecutorOptions[K]
  >;
};

/**
 * The executor's options, given to an adapter's factory: as they are, with
 * some read from the invocation's environment one by one
 * ({@link RuntimeAdapterFieldOptions}), or all of them as a function of it.
 * Options that depend on the environment are resolved once per distinct
 * environment object, held weakly, so a platform that passes the same `env`
 * to every invocation builds one executor.
 */
export type RuntimeAdapterOptions<TEnv> =
  RuntimeAdapterFieldOptions<TEnv> | ((env: TEnv) => RemoteExecutorOptions);

/** Whether `options` reads any field from the environment. */
function readsEnvironment<TEnv>(
  options: RuntimeAdapterFieldOptions<TEnv>,
): boolean {
  return ENV_OPTION_KEYS.some((key) => typeof options[key] === "function");
}

/**
 * Whether an option is given as a function of the environment. Exact for
 * {@link ENV_OPTION_KEYS}: none of their own values is ever a function.
 */
function isOfEnvironment<TEnv, T>(
  value: EnvValued<TEnv, T>,
): value is (env: TEnv) => T {
  return typeof value === "function";
}

/** One option for one environment: read from it when given as a function. */
function fromEnvironment<TEnv, T>(
  value: EnvValued<TEnv, T>,
  environment: TEnv,
): T {
  return isOfEnvironment(value) ? value(environment) : value;
}

/** The options for one environment, each field given as a function read from it. */
function resolveFields<TEnv>(
  options: RuntimeAdapterFieldOptions<TEnv>,
  environment: TEnv,
): RemoteExecutorOptions {
  const {
    secret,
    name,
    maxBatch,
    maxDurationMs,
    maxBodyBytes,
    maxConcurrency,
    idempotencyTtl,
    store,
    nonces,
    heartbeatMs,
    ...rest
  } = options;
  const resolved: RemoteExecutorOptions = {
    ...rest,
    secret: fromEnvironment(secret, environment),
  };
  // Only the options given are set, as when they are given as they are.
  return {
    ...resolved,
    ...(name === undefined ? {} : { name: fromEnvironment(name, environment) }),
    ...(maxBatch === undefined
      ? {}
      : { maxBatch: fromEnvironment(maxBatch, environment) }),
    ...(maxDurationMs === undefined
      ? {}
      : { maxDurationMs: fromEnvironment(maxDurationMs, environment) }),
    ...(maxBodyBytes === undefined
      ? {}
      : { maxBodyBytes: fromEnvironment(maxBodyBytes, environment) }),
    ...(maxConcurrency === undefined
      ? {}
      : { maxConcurrency: fromEnvironment(maxConcurrency, environment) }),
    ...(idempotencyTtl === undefined
      ? {}
      : { idempotencyTtl: fromEnvironment(idempotencyTtl, environment) }),
    ...(store === undefined
      ? {}
      : { store: fromEnvironment(store, environment) }),
    ...(nonces === undefined
      ? {}
      : { nonces: fromEnvironment(nonces, environment) }),
    ...(heartbeatMs === undefined
      ? {}
      : { heartbeatMs: fromEnvironment(heartbeatMs, environment) }),
  };
}

/** What {@link defineRuntimeAdapter} returns: call it with the executor's options to get the platform's handler. */
export type RuntimeAdapterFactory<
  TArgs extends unknown[],
  TResult,
  TEnv = undefined,
> = (
  options: RuntimeAdapterOptions<TEnv>,
) => (...args: TArgs) => Promise<TResult>;

/** Refuses a definition this build cannot run. */
function checkDefinition<TArgs extends unknown[], TResult, TEnv>(
  definition: RuntimeAdapterDefinition<TArgs, TResult, TEnv>,
): void {
  if (definition === null || typeof definition !== "object") {
    throw new ConfigError(
      "defineRuntimeAdapter: the definition must be an object",
    );
  }
  const { name, version, apiVersion } = definition;
  if (typeof name !== "string" || name.length === 0 || name.length > 214) {
    throw new ConfigError(
      "defineRuntimeAdapter: name must be a non-empty string of at most 214 characters",
      { name },
    );
  }
  if (typeof version !== "string" || !SEMVER.test(version)) {
    throw new ConfigError(
      `Runtime adapter ${name}: version must be semver, e.g. "1.0.0"`,
      { name, version },
    );
  }
  const match =
    typeof apiVersion === "string" ? API_VERSION.exec(apiVersion) : null;
  if (match === null) {
    throw new ConfigError(
      `Runtime adapter ${name}: apiVersion must be a "major.minor" string, e.g. "${RUNTIME_ADAPTER_API}"`,
      { name, apiVersion },
    );
  }
  const hostMajor = Number(RUNTIME_ADAPTER_API.split(".")[0]);
  const major = Number(match[1]);
  if (major !== hostMajor) {
    throw new ConfigError(
      `Runtime adapter ${name} was written for the runtime adapter API ${apiVersion}, and this @bunnery/jobs speaks ${RUNTIME_ADAPTER_API}: upgrade ${major > hostMajor ? "@bunnery/jobs" : "the adapter"}`,
      { name, apiVersion, host: RUNTIME_ADAPTER_API },
    );
  }
  for (const member of ["toRequest", "fromResponse"] as const) {
    if (typeof definition[member] !== "function") {
      throw new ConfigError(
        `Runtime adapter ${name}: ${member} must be a function`,
        { name },
      );
    }
  }
  for (const member of ["env", "waitUntil"] as const) {
    if (
      definition[member] !== undefined &&
      typeof definition[member] !== "function"
    ) {
      throw new ConfigError(
        `Runtime adapter ${name}: ${member} must be a function when given`,
        { name },
      );
    }
  }
  for (const member of ["maxDurationMs", "maxBodyBytes"] as const) {
    const value = definition[member];
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
      throw new ConfigError(
        `Runtime adapter ${name}: ${member} must be a positive integer when given`,
        { name, [member]: value },
      );
    }
  }
}

/** The lower of the option and the platform's ceiling, either of which may be absent. */
function clamp(
  option: number | undefined,
  ceiling: number | undefined,
): number | undefined {
  if (ceiling === undefined) {
    return option;
  }
  return option === undefined ? ceiling : Math.min(option, ceiling);
}

/**
 * Makes a runtime adapter: give it how a platform's arguments become a
 * `Request` and a `Response` its result, and call what it returns with the
 * executor's options to get the platform's handler. Every request runs
 * through one `createRemoteExecutor()` per environment, so idempotency,
 * replay protection and drain behave as on any other host; the handshake
 * reports the adapter's name as `runtime` and `name@version` as `sdk`, and
 * advertises no more than the platform's `maxDurationMs` and `maxBodyBytes`.
 *
 * ```ts
 * import { defineRuntimeAdapter, RUNTIME_ADAPTER_API } from "@bunnery/jobs/remote";
 *
 * export const createAcmeHandler = defineRuntimeAdapter({
 *   name: "@acme/bun-jobs-provider-acme/runtime",
 *   version: "1.0.0",
 *   apiVersion: RUNTIME_ADAPTER_API,
 *   maxDurationMs: 60_000,
 *   toRequest: (event: AcmeEvent) =>
 *     new Request(event.url, { method: event.method, headers: event.headers, body: event.rawBody }),
 *   fromResponse: async (response) => ({
 *     status: response.status,
 *     headers: Object.fromEntries(response.headers),
 *     body: new Uint8Array(await response.arrayBuffer()),
 *   }),
 * });
 * ```
 *
 * @throws {ConfigError} for a definition it cannot run: no name, a version
 *   that is not semver, an `apiVersion` of another major, a missing
 *   `toRequest` or `fromResponse`, or a ceiling that is not a positive
 *   integer. The factory throws `createRemoteExecutor`'s `ConfigError` for
 *   unusable options, at the call for options given as they are and at the
 *   first invocation of each environment for options given as a function.
 */
export function defineRuntimeAdapter<TArgs extends unknown[], TResult, TEnv>(
  definition: RuntimeAdapterDefinition<TArgs, TResult, TEnv> & {
    readonly env: (...args: TArgs) => TEnv;
  },
): RuntimeAdapterFactory<TArgs, TResult, TEnv>;
export function defineRuntimeAdapter<TArgs extends unknown[], TResult>(
  definition: RuntimeAdapterDefinition<TArgs, TResult>,
): RuntimeAdapterFactory<TArgs, TResult>;
export function defineRuntimeAdapter<TArgs extends unknown[], TResult, TEnv>(
  definition: RuntimeAdapterDefinition<TArgs, TResult, TEnv | undefined>,
): RuntimeAdapterFactory<TArgs, TResult, TEnv | undefined> {
  checkDefinition(definition);
  const { name, version, toRequest, fromResponse, env, waitUntil } = definition;
  if (
    definition.streaming !== undefined &&
    typeof definition.streaming !== "boolean"
  ) {
    throw new ConfigError(
      `Runtime adapter ${name}: streaming must be true or false`,
    );
  }
  const identity = Object.freeze({
    runtime: name,
    sdk: `${name}@${version}`,
    ...(definition.streaming === false ? { streaming: false } : {}),
  });
  const build = (options: RemoteExecutorOptions): RemoteExecutor => {
    if (options === null || typeof options !== "object") {
      throw new ConfigError(
        `Runtime adapter ${name}: the executor's options must be an object, or a function of the environment returning one`,
      );
    }
    return createRemoteExecutorWith(
      subtleHmacSha256,
      {
        ...options,
        maxDurationMs: clamp(options.maxDurationMs, definition.maxDurationMs),
        maxBodyBytes: clamp(options.maxBodyBytes, definition.maxBodyBytes),
      },
      identity,
    );
  };
  return (options) => {
    if (
      options === null ||
      (typeof options !== "object" && typeof options !== "function")
    ) {
      throw new ConfigError(
        `Runtime adapter ${name}: the executor's options must be an object, or a function of the environment returning one`,
      );
    }
    let executorFor: (args: TArgs) => RemoteExecutor;
    if (typeof options === "function" || readsEnvironment(options)) {
      const optionsFor = (
        environment: TEnv | undefined,
      ): RemoteExecutorOptions =>
        typeof options === "function"
          ? options(environment)
          : resolveFields(options, environment);
      const byObject = new WeakMap<object, RemoteExecutor>();
      const byValue = new Map<TEnv | undefined, RemoteExecutor>();
      executorFor = (args) => {
        const environment = env === undefined ? undefined : env(...args);
        const keyed = typeof environment === "object" && environment !== null;
        const cached = keyed
          ? byObject.get(environment)
          : byValue.get(environment);
        if (cached !== undefined) {
          return cached;
        }
        const executor = build(optionsFor(environment));
        if (keyed) {
          byObject.set(environment, executor);
        } else if (byValue.size < 16) {
          byValue.set(environment, executor);
        }
        return executor;
      };
    } else {
      // No field reads the environment, so this is the options as given.
      const executor = build(resolveFields(options, undefined));
      executorFor = () => executor;
    }
    const handler = async (...args: TArgs): Promise<TResult> => {
      const work = (async () => {
        const executor = executorFor(args);
        const response = await executor(await toRequest(...args));
        return await fromResponse(response, ...args);
      })();
      if (waitUntil !== undefined) {
        waitUntil(
          work.catch(() => undefined),
          ...args,
        );
      }
      return await work;
    };
    // A rest parameter declares none, and some hosts read that: Deno.serve
    // calls a handler whose `length` is 0 with no arguments at all, so the
    // request never arrived. The handler declares what `toRequest` takes.
    Object.defineProperty(handler, "length", {
      value: Math.max(1, toRequest.length),
    });
    return handler;
  };
}
