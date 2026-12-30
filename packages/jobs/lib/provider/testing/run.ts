import type { LogEvent } from "@bunnery/common";
import type { DriverConfig, QueueDemand } from "../../drivers/index";
import type { Summoner, SummonRequest } from "../../summon/types";
import type { ProviderCallContext } from "../context";
import type {
  ProviderIdentity,
  SummonCapabilities,
  SummonFacet,
} from "../define";
import type { FakeInternals, FakePlatform } from "./fake";
import type { ConformanceCheck } from "./report";
import { Buffer } from "node:buffer";
import { createTestLogger } from "@bunnery/common";
import { SUMMON_ARGS } from "../../summon/args";
import { wireRequest } from "../../summon/controller";
import { attemptId, dedupeKeyFor } from "../../summon/marker";
import { providerCallContext } from "../context";
import { readLogValue, redactingLogger, textRedactor } from "../redact";
import { readErrorCode } from "../../shared/errors";
import type { LogValue } from "../../shared/logger";

/**
 * The state one conformance run shares between its check groups: the
 * provider as configured, the fake, the call context the kit hands the
 * provider, and everything collected for the secrets scan. Internal.
 */

/** The timer functions as they were when this module loaded: the kit's own timers are never the provider's. */
export const KIT_TIMERS = {
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
} as const;

/** How long one provider call may take before the kit gives up on it, in ms. */
export const CALL_DEADLINE_MS = 15_000;

/** The queue the kit's direct calls name, in the run's own namespace ({@link KitRun.namespace}). */
export const DIRECT_QUEUE = "work";

/** A worker's longest life the kit asks for when the platform allows it, in ms. */
export const KIT_LIFETIME_MS = 3_600_000;

/** A call's outcome: its value, or what it threw. */
export type CallOutcome<T> =
  | {
      /** It answered. */
      ok: true;
      /** What it answered. */
      value: T;
    }
  | {
      /** It threw, or outlived its deadline. */
      ok: false;
      /** What it threw. */
      error: LogValue;
    };

/** The kit's timeout: a provider call outlived {@link CALL_DEADLINE_MS}. */
export class KitDeadlineError extends Error {
  constructor(ms: number) {
    super(`the call did not settle within ${ms}ms`);
    this.name = "KitDeadlineError";
  }
}

/** One conformance run's shared state. */
export interface KitRun {
  /** The provider's identity. */
  readonly identity: ProviderIdentity;
  /** The provider as configured: what a controller is handed. */
  readonly summoner: Summoner;
  /** Its summon facet. */
  readonly facet: SummonFacet;
  /** The facet's declared capabilities. */
  readonly capabilities: SummonCapabilities;
  /**
   * The namespace the kit's direct calls name: random per run, so two kit
   * runs never share one, and purged by the handoff with the rest.
   */
  readonly namespace: string;
  /**
   * The fake, or `undefined` for a provider with no platform API, which
   * starts its units itself (`localCompute`): see {@link KitRun.selfHosted}.
   */
  readonly platform: FakePlatform | undefined;
  /** The fake's internals, when there is a fake. */
  readonly internals: FakeInternals | undefined;
  /**
   * Whether the provider starts its units itself, with no platform to fake:
   * units are then known only by the handles `summon` answers and what
   * `status()` says of them, and the checks that need a platform to inject
   * a fault into or record a request on are skipped.
   */
  readonly selfHosted: boolean;
  /** Every handle a call answered, in order: a self-hosted run's units, stopped when it ends. */
  readonly handles: Set<string>;
  /** How many times the provider called `ctx.fetch`: a self-hosted provider must not at all. */
  fetchCalls: () => number;
  /** The backend the handoff and the compare-and-set check run on, when given. */
  readonly driver: DriverConfig | undefined;
  /**
   * A fresh instance of the provider, configured as {@link KitRun.summoner}
   * was and not yet awaited (an asynchronous config is then still
   * validating), or that same summoner when the kit was given one configured.
   */
  readonly fresh: () => Summoner;
  /** The secret values (canaries) the scan looks for. */
  readonly secrets: string[];
  /** Everything @bunnery/jobs would write, collected for the secrets scan. */
  readonly scanned: LogValue[];
  /** Every log line the provider and the kit's controllers wrote. */
  readonly logs: LogEvent[];
  /** The `ctx.fetch` the kit hands the provider: tags requests to the fake. */
  readonly fetch: typeof fetch;
  /** A logger collecting into {@link KitRun.logs}. */
  readonly logger: ReturnType<typeof createTestLogger>["logger"];
  /** A call context whose signal is `signal`, logging through the redacting pipeline. */
  context: (signal: AbortSignal) => ProviderCallContext;
  /**
   * Calls the provider with a fresh context, aborting its signal at
   * `deadlineMs`, and records what came back for the secrets scan.
   */
  call: <T>(
    fn: (context: ProviderCallContext) => Promise<T>,
    deadlineMs?: number,
  ) => Promise<CallOutcome<T>>;
  /** A request as the controller builds one, for a fresh attempt id unless `id` is given. */
  request: (options?: {
    /** The attempt id. */
    id?: string;
    /** Workers wanted. Defaults to `1`. */
    count?: number;
    /** The scale target. Defaults to `count`. */
    target?: number;
    /** The worker's longest life, in ms. */
    maxLifetimeMs?: number;
    /**
     * Every queue the unit is for, in order, as a shared unit's request
     * names them: the first becomes `queue`. Defaults to {@link DIRECT_QUEUE}
     * alone.
     */
    queues?: readonly string[];
    /** The summon group, as a shared unit's request names it: written to `argv` whenever given. */
    group?: string;
    /** The request's `env` (the policy's static environment). Defaults to `{}`. */
    env?: Readonly<Record<string, string>>;
  }) => SummonRequest;
  /** Records a check's outcome. */
  set: (
    id: string,
    status: ConformanceCheck["status"],
    detail?: string,
  ) => void;
  /** Whether a check is to run: it exists and the caller did not skip it. */
  wanted: (id: string) => boolean;
  /** Units started so far: the fake's, or for a self-hosted provider the distinct handles answered. */
  unitCount: () => number;
  /**
   * A host-side failure (a controller, a driver, the kit itself) for a
   * report: its name, code and message, with the run's secrets redacted.
   */
  explain: <TError>(error: TError) => string;
  /**
   * Under `passes: "lookup"`, deploys the fake for the policy of a request
   * (`argv` with or without its id, or a controller's static arguments):
   * calls the fake's `deploy` with the static arguments, as a user deploys
   * a pool once per policy. Does nothing otherwise.
   */
  deploy: (argv: readonly string[]) => void;
}

/**
 * A lookup pool's static arguments for a request's `argv` or a controller's
 * static arguments: every summon argument but the id, then the lookup flag.
 */
export function staticArgsOf(argv: readonly string[]): string[] {
  const id = `${SUMMON_ARGS.id}=`;
  return [
    ...argv.filter(
      (arg) =>
        !arg.startsWith(id) &&
        arg !== SUMMON_ARGS.lookup &&
        !arg.startsWith(`${SUMMON_ARGS.lookup}=`),
    ),
    `${SUMMON_ARGS.lookup}=1`,
  ];
}

/** A random hex string. */
export function randomHex(bytes: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString(
    "hex",
  );
}

/** A demand reading for `count` waiting jobs. */
function demandFor(count: number): QueueDemand {
  return {
    at: Date.now(),
    paused: false,
    waiting: count,
    dueNow: 0,
    stalled: 0,
    active: 0,
    workers: 0,
    nextDueAt: null,
    demand: count,
    outstanding: count,
    capped: false,
    exact: true,
  };
}

/** The longest life the kit asks a worker for: an hour, or the platform's cap below it. */
export function kitLifetime(capabilities: SummonCapabilities): number {
  return capabilities.maxLifetimeMs === null
    ? KIT_LIFETIME_MS
    : Math.min(KIT_LIFETIME_MS, capabilities.maxLifetimeMs);
}

/** Builds a run's shared state. */
export function createRun(input: {
  /** The provider's identity. */
  identity: ProviderIdentity;
  /** The configured provider. */
  summoner: Summoner;
  /** The fake, when there is one. */
  platform: FakePlatform | undefined;
  /** Its internals, when there is a fake. */
  internals: FakeInternals | undefined;
  /** The handoff's backend, when given. */
  driver: DriverConfig | undefined;
  /** A fresh configured instance. */
  fresh: () => Summoner;
  /** The secrets to scan for. */
  secrets: string[];
  /** Records a check's outcome. */
  set: KitRun["set"];
  /** Whether a check is to run. */
  wanted: KitRun["wanted"];
}): KitRun {
  const { logger, events } = createTestLogger();
  const facet = input.summoner.summon;
  const capabilities = facet.capabilities;
  const scanned: LogValue[] = [];
  const handles = new Set<string>();
  const origin =
    input.platform === undefined
      ? undefined
      : new URL(input.platform.url).origin;
  const tag = input.internals?.tag;
  const epoch = randomHex(8);
  const namespace = `conformance-direct-${randomHex(6)}`;
  input.internals?.namespaces.push(namespace);
  let version = 0;

  let fetchCalls = 0;
  const kitFetch: typeof fetch = Object.assign(
    async (
      target: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ): Promise<Response> => {
      fetchCalls++;
      const request =
        target instanceof Request
          ? new Request(target, init)
          : new Request(String(target), init);
      if (tag !== undefined && new URL(request.url).origin === origin) {
        const headers = new Headers(request.headers);
        headers.set(tag.header, tag.value);
        return await fetch(new Request(request, { headers }));
      }
      return await fetch(request);
    },
    { preconnect: fetch.preconnect },
  );

  const context = (signal: AbortSignal): ProviderCallContext =>
    providerCallContext(
      signal,
      redactingLogger(logger, input.secrets),
      kitFetch,
    );

  const run: KitRun = {
    identity: input.identity,
    summoner: input.summoner,
    facet,
    capabilities,
    namespace,
    platform: input.platform,
    internals: input.internals,
    selfHosted: input.platform === undefined,
    handles,
    fetchCalls: () => fetchCalls,
    driver: input.driver,
    fresh: input.fresh,
    secrets: input.secrets,
    scanned,
    logs: events,
    fetch: kitFetch,
    logger,
    context,
    call: async (fn, deadlineMs = CALL_DEADLINE_MS) => {
      const abort = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = KIT_TIMERS.setTimeout(() => {
          const error = new KitDeadlineError(deadlineMs);
          abort.abort(error);
          reject(error);
        }, deadlineMs);
      });
      try {
        const value = await Promise.race([fn(context(abort.signal)), deadline]);
        scanned.push(readLogValue(value));
        for (const handle of answeredHandles(value)) {
          handles.add(handle);
        }
        return { ok: true, value };
      } catch (error) {
        const thrown = readLogValue(error);
        scanned.push(thrown);
        return { ok: false, error: thrown };
      } finally {
        KIT_TIMERS.clearTimeout(timer);
      }
    },
    request: (options = {}) => {
      const count = options.count ?? 1;
      const id =
        options.id ?? attemptId(namespace, DIRECT_QUEUE, epoch, ++version);
      const request: SummonRequest = {
        ...wireRequest(
          { id, count, target: options.target ?? count },
          {
            namespace,
            queue: options.queues?.[0] ?? DIRECT_QUEUE,
            ...(options.queues === undefined ? {} : { queues: options.queues }),
            ...(options.group === undefined ? {} : { group: options.group }),
            kind: input.identity.kind,
            style: capabilities.style,
            stopSignal: capabilities.shutdown.signal,
            dedupeKey: dedupeKeyFor(capabilities.dedupe),
            graceMs: capabilities.shutdown.graceMs,
            maxLifetime: options.maxLifetimeMs ?? kitLifetime(capabilities),
            env: { ...options.env },
          },
        ),
        demand: demandFor(count),
        reason: "poll",
      };
      run.deploy(request.argv);
      return request;
    },
    set: input.set,
    wanted: input.wanted,
    unitCount: () => input.internals?.unitCount() ?? handles.size,
    deploy: (argv) => {
      if (capabilities.passes === "lookup") {
        input.platform?.deploy?.(staticArgsOf(argv));
      }
    },
    explain: (error) => {
      const what = describeThrown(error);
      const message = error instanceof Error ? error.message : "";
      return message === ""
        ? what
        : `${what}: ${textRedactor(input.secrets)(message)}`;
    },
  };
  return run;
}

/**
 * The fake and its internals, for a check group that never runs
 * self-hosted (its checks are skipped there).
 *
 * @throws {Error} on a self-hosted run: a kit bug, never a provider's.
 */
export function fakeOf(run: KitRun): {
  /** The fake. */
  platform: FakePlatform;
  /** Its internals. */
  internals: FakeInternals;
} {
  if (run.platform === undefined || run.internals === undefined) {
    throw new Error(
      "the conformance kit ran a platform check with no platform",
    );
  }
  return { platform: run.platform, internals: run.internals };
}

/** The handles a call's value carries, when it is a `SummonResult` with some. */
function answeredHandles<TValue>(value: TValue): string[] {
  if (typeof value !== "object" || value === null || !("status" in value)) {
    return [];
  }
  const handles = readLogValue(Reflect.get(value, "handles"));
  return Array.isArray(handles)
    ? handles.filter((handle): handle is string => typeof handle === "string")
    : [];
}

/** A short, secret-free name for what a call threw. */
export function describeThrown<TError>(error: TError): string {
  if (error instanceof Error) {
    const code = readErrorCode(error);
    return code !== undefined && code.length > 0
      ? `${error.name} (${code})`
      : error.name;
  }
  return typeof error;
}

/** How long the kit gives `cancel()` to stop the units a group started, in ms. */
export const STOP_UNITS_MS = 30_000;

/** The handles each run has already stopped, so none is cancelled twice. */
const STOPPED = new WeakMap<KitRun, Set<string>>();

/**
 * Cancels the units `handles` names that the kit has not stopped yet. Best
 * effort: a provider without `cancel()` keeps its units, and a failed
 * cancel is recorded like any call (and scanned for secrets).
 */
export async function stopHandles(
  run: KitRun,
  handles: readonly string[],
): Promise<void> {
  const { cancel } = run.facet;
  let stopped = STOPPED.get(run);
  if (stopped === undefined) {
    stopped = new Set();
    STOPPED.set(run, stopped);
  }
  const pending = handles.filter((handle) => !stopped.has(handle));
  if (cancel === undefined || pending.length === 0) {
    return;
  }
  for (const handle of pending) {
    stopped.add(handle);
  }
  await run.call(
    async (context) => await cancel(pending, context),
    STOP_UNITS_MS,
  );
}

/**
 * Runs one group of checks, then stops every unit it started: a later
 * group starts from no units of the kit's own, so a provider with a fixed
 * pool (a wake pool of 16 machines, a host limited to N processes) has its
 * whole pool for each group, as it would in production between bursts.
 */
export async function inGroup(
  run: KitRun,
  group: () => Promise<void>,
): Promise<void> {
  const before = new Set(run.handles);
  try {
    await group();
  } finally {
    await stopHandles(
      run,
      [...run.handles].filter((handle) => !before.has(handle)),
    );
  }
}
