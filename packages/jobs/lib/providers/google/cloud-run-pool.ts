/**
 * `cloudRunWorkerPool`: a Cloud Run worker pool whose instance count each
 * summon raises and a release sets back to zero. Its units run one fixed
 * command line and look their attempt up at boot.
 */
import type {
  ComputeProvider,
  ProviderCallContext,
  ProviderCheck,
  ProviderSetupContext,
  StandardSchemaV1,
  SummonCapabilities,
  SummonFacet,
  SummonReleaseRequest,
  SummonRequest,
} from "../../provider/index";
import type { GoogleTokenSource } from "../../provider/auth/index";
import type { Issue } from "./shared";
import { toStandardSchema } from "@bunnery/common";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "../../provider/index";
import {
  accessFact,
  credentialsOption,
  endpointOption,
  googleCall,
  googleError,
  operationCode,
  operationError,
  optionalMs,
  PROJECT,
  REGION,
  requiredString,
  RESOURCE_NAME,
} from "./shared";

/** What `cloudRunWorkerPool` takes. */
export interface CloudRunWorkerPoolOptions {
  /** The Google Cloud project's id (or number) the worker pool is in. */
  project: string;
  /** The worker pool's region, e.g. `"europe-west1"`. */
  region: string;
  /**
   * The worker pool's name. Deploy it once with the policy's static
   * arguments (`summonStaticArgs()`) as one container's `args`, after the
   * image's entry point, and a manual instance count of `0`.
   */
  workerPool: string;
  /**
   * The most instances the pool may run: a summon never raises the count
   * past it, and answers `at-capacity` once it is there. Required, a whole
   * number from 1 to 1,000.
   */
  maxInstances: number;
  /**
   * Where the access token comes from: a service-account key, `{ metadata:
   * true }`, or a function returning a token. Defaults to Google's chain:
   * `GOOGLE_APPLICATION_CREDENTIALS`, then the metadata server.
   */
  credentials?: GoogleTokenSource;
  /** The Cloud Run Admin API's origin, for tests. Defaults to `https://run.googleapis.com`. */
  endpoint?: string;
  /**
   * How long a new instance may take to look its attempt up and register its
   * worker before the attempt counts as lost, in ms; also how long the pool
   * waits at `maxInstances` before it is asked again. Defaults to `180_000`.
   */
  bootBudget?: number;
}

/** `cloudRunWorkerPool`'s validated config. */
export interface CloudRunWorkerPoolConfig {
  /** The project. */
  readonly project: string;
  /** The region. */
  readonly region: string;
  /** The worker pool. */
  readonly workerPool: string;
  /** The ceiling on its instance count. */
  readonly maxInstances: number;
  /** Where the token comes from; `undefined` for the chain. */
  readonly credentials: GoogleTokenSource | undefined;
  /** The API's origin. */
  readonly endpoint: string;
  /** The boot budget, in ms. */
  readonly bootBudgetMs: number;
}

/** Cloud Run's grace between `SIGTERM` and `SIGKILL`, fixed by the platform. */
const CLOUD_RUN_GRACE_MS = 10_000;

/** The largest `maxInstances` the provider takes. */
const MAX_INSTANCES = 1_000;

/** The name of the API, in messages. */
const LABEL = "Cloud Run";

/** The permissions `validate()` asks for: reading the pool, and changing its count. */
const PERMISSIONS = ["run.workerpools.get", "run.workerpools.update"] as const;

/** What every summon argument starts with. */
const SUMMON_PREFIX = "--bun-jobs-summon-";

/**
 * The summon arguments the pool reads, by the names the summon protocol
 * gives them (`SUMMON_ARGS` in the package root, which a provider does not
 * import).
 */
const SUMMON_ARGS = {
  id: "--bun-jobs-summon-id",
  namespace: "--bun-jobs-summon-namespace",
  queue: "--bun-jobs-summon-queue",
  group: "--bun-jobs-summon-group",
  lookup: "--bun-jobs-summon-lookup",
} as const;

/** The lookup flag with its value's `=`. */
const LOOKUP_PREFIX = `${SUMMON_ARGS.lookup}=`;

/** Whether an argument is the lookup flag, bare or with a value, as the worker reads it. */
function isLookupFlag(arg: string): boolean {
  return (
    arg === SUMMON_ARGS.lookup ||
    (arg.startsWith(LOOKUP_PREFIX) && arg.length > LOOKUP_PREFIX.length)
  );
}

/** Whether a command line carries the lookup flag. */
function hasLookupFlag(argv: readonly string[]): boolean {
  return argv.some(isLookupFlag);
}

/** Validates `cloudRunWorkerPool`'s options. */
function validate(
  input: unknown,
): { value: CloudRunWorkerPoolConfig } | { issues: Issue[] } {
  if (typeof input !== "object" || input === null) {
    return {
      issues: [{ message: "options are required", path: ["project"] }],
    };
  }
  const given = input as Record<string, unknown>;
  const issues: Issue[] = [];
  const project = requiredString(
    given,
    "project",
    issues,
    PROJECT,
    'a project id such as "my-project-123"',
  );
  const region = requiredString(
    given,
    "region",
    issues,
    REGION,
    'a region such as "europe-west1"',
  );
  const workerPool = requiredString(
    given,
    "workerPool",
    issues,
    RESOURCE_NAME,
    "a worker pool name: lower-case letters, digits and hyphens",
  );
  const maxInstances = given.maxInstances;
  if (
    typeof maxInstances !== "number" ||
    !Number.isSafeInteger(maxInstances) ||
    maxInstances < 1 ||
    maxInstances > MAX_INSTANCES
  ) {
    issues.push({
      message:
        maxInstances === undefined
          ? "maxInstances is required: the most instances the pool may run"
          : `maxInstances must be a whole number from 1 to ${MAX_INSTANCES}`,
      path: ["maxInstances"],
    });
  }
  const credentials = credentialsOption(given, issues);
  const endpoint = endpointOption(given, "https://run.googleapis.com", issues);
  const bootBudgetMs = optionalMs(
    given,
    "bootBudget",
    180_000,
    1_000,
    86_400_000,
    issues,
  );
  if (issues.length > 0) return { issues };
  return {
    value: {
      project,
      region,
      workerPool,
      maxInstances: maxInstances as number,
      credentials,
      endpoint,
      bootBudgetMs,
    },
  };
}

/** The config schema `cloudRunWorkerPool` declares. */
const cloudRunWorkerPoolSchema: StandardSchemaV1<
  CloudRunWorkerPoolOptions,
  CloudRunWorkerPoolConfig
> = toStandardSchema<CloudRunWorkerPoolOptions, CloudRunWorkerPoolConfig>(
  validate,
  { vendor: "bun-jobs" },
);

/** The worker pool's resource name. */
function poolName(config: CloudRunWorkerPoolConfig): string {
  return `projects/${config.project}/locations/${config.region}/workerPools/${config.workerPool}`;
}

/** The worker pool's URL under the API's `v2`. */
function poolUrl(config: CloudRunWorkerPoolConfig): string {
  return `${config.endpoint}/v2/${poolName(config)}`;
}

/** What `workerPools.get` answers, as far as the provider reads it. */
interface PoolAnswer {
  /** The resource's fingerprint, sent back on a change. */
  etag?: unknown;
  /** The pool's scaling. */
  scaling?: {
    /** The instances it runs in manual scaling. */
    manualInstanceCount?: unknown;
  };
  /** The revision template. */
  template?: {
    /** Its containers. */
    containers?: {
      /** The container's name. */
      name?: unknown;
      /** Its arguments, after the image's entry point. */
      args?: unknown;
    }[];
  };
}

/** What a read of the pool gives the provider. */
interface PoolRead {
  /** The instance count now. */
  current: number;
  /** The etag, when the API sent one. */
  etag: string | undefined;
  /**
   * The summon arguments the pool was deployed with, in order, without the
   * lookup flag; `undefined` when no container carries the lookup flag, and
   * `null` when more than one does.
   */
  statics: string[] | undefined | null;
}

/** Reads the pool: one `GET`, throwing the mapped `ProviderError` unless it answered OK. */
async function readPool(
  config: CloudRunWorkerPoolConfig,
  ctx: ProviderCallContext,
): Promise<PoolRead> {
  const answer = await googleCall(
    {
      label: LABEL,
      credentials: config.credentials,
      url: poolUrl(config),
    },
    ctx,
  );
  if (!answer.response.ok) {
    throw googleError(LABEL, answer.response, answer.body);
  }
  return poolFacts(answer.body ?? {});
}

/** The facts of a pool answer. */
function poolFacts(body: PoolAnswer): PoolRead {
  const count = body.scaling?.manualInstanceCount;
  const looking = (body.template?.containers ?? []).flatMap((container) => {
    const args = Array.isArray(container.args)
      ? container.args.filter((one): one is string => typeof one === "string")
      : [];
    return hasLookupFlag(args) ? [args] : [];
  });
  return {
    current:
      typeof count === "number" && Number.isSafeInteger(count) && count > 0
        ? count
        : 0,
    etag: typeof body.etag === "string" ? body.etag : undefined,
    statics:
      looking.length === 0
        ? undefined
        : looking.length > 1
          ? null
          : summonArgsOf(looking[0], false),
  };
}

/**
 * The summon arguments of a command line, in order, without the lookup flag
 * and (with `dropId`) the id: what a pool's static arguments and a request's
 * `argv` are compared by.
 */
function summonArgsOf(argv: readonly string[], dropId: boolean): string[] {
  return argv.filter(
    (arg) =>
      arg.startsWith(SUMMON_PREFIX) &&
      !isLookupFlag(arg) &&
      !(dropId && arg.startsWith(`${SUMMON_ARGS.id}=`)),
  );
}

/** The values of one summon argument, in order. */
function valuesOf(statics: readonly string[], name: string): string[] {
  const prefix = `${name}=`;
  return statics
    .filter((arg) => arg.startsWith(prefix))
    .map((arg) => arg.slice(prefix.length));
}

/** The `misconfigured` refusal of a pool with no lookup container, or several. */
function noLookupContainer(
  config: CloudRunWorkerPoolConfig,
  several: boolean,
): ProviderError {
  return new ProviderError(
    several
      ? `worker pool ${config.workerPool} has several containers carrying ${SUMMON_ARGS.lookup}: give it to the worker's container alone`
      : `worker pool ${config.workerPool} has no container carrying ${SUMMON_ARGS.lookup}: deploy it with summonStaticArgs()'s arguments`,
    "misconfigured",
  );
}

/** The `misconfigured` refusal of a pool deployed for another policy, naming what differs. */
function otherPolicy(
  config: CloudRunWorkerPoolConfig,
  what: string,
): ProviderError {
  return new ProviderError(
    `worker pool ${config.workerPool} was deployed with other summon arguments than this policy's (${what} differs): redeploy it with summonStaticArgs()'s arguments`,
    "misconfigured",
  );
}

/** The first summon argument that differs between two lists, by name, or `undefined`. */
function firstDifference(
  deployed: readonly string[],
  asked: readonly string[],
): string | undefined {
  const length = Math.max(deployed.length, asked.length);
  for (let index = 0; index < length; index++) {
    if (deployed[index] !== asked[index]) {
      const arg = asked[index] ?? deployed[index];
      const name = arg.split("=")[0];
      return name.slice(SUMMON_PREFIX.length);
    }
  }
  return undefined;
}

/** The pool's statics, or the refusal of a pool deployed without them. */
function staticsOf(config: CloudRunWorkerPoolConfig, read: PoolRead): string[] {
  if (read.statics === undefined || read.statics === null) {
    throw noLookupContainer(config, read.statics === null);
  }
  return read.statics;
}

/** The summon guard: the request's arguments without its id must be the pool's. */
function guardSummon(
  config: CloudRunWorkerPoolConfig,
  read: PoolRead,
  request: Pick<SummonRequest, "argv">,
): void {
  const differs = firstDifference(
    staticsOf(config, read),
    summonArgsOf(request.argv, true),
  );
  if (differs !== undefined) throw otherPolicy(config, differs);
}

/** The release guard: the request's namespace, group and queues must be the pool's. */
function guardRelease(
  config: CloudRunWorkerPoolConfig,
  read: PoolRead,
  request: SummonReleaseRequest,
): void {
  const statics = staticsOf(config, read);
  const [namespace] = valuesOf(statics, SUMMON_ARGS.namespace);
  if (namespace !== request.namespace) throw otherPolicy(config, "namespace");
  const [group] = valuesOf(statics, SUMMON_ARGS.group);
  if (group !== request.group) throw otherPolicy(config, "group");
  const queues = valuesOf(statics, SUMMON_ARGS.queue);
  const asked = request.queues ?? [request.queue];
  if (queues.length !== asked.length) throw otherPolicy(config, "queue");
  for (let index = 0; index < queues.length; index++) {
    if (queues[index] !== String(asked[index])) {
      throw otherPolicy(config, "queue");
    }
  }
}

/** What a change of the pool answers: a long-running operation. */
interface OperationAnswer {
  /** Whether it already finished. */
  done?: unknown;
  /** Its error, when it already failed. */
  error?: unknown;
}

/**
 * Sets the pool's instance count, sending the etag the read gave, so a
 * change made since (another replica's, a hand edit) is refused rather than
 * overwritten: then a `transient` error, and the next check reads again.
 * Answers the code of an operation that already failed for capacity
 * (`RESOURCE_EXHAUSTED`, `UNAVAILABLE`), which started nothing.
 */
async function setCount(
  config: CloudRunWorkerPoolConfig,
  ctx: ProviderCallContext,
  read: PoolRead,
  count: number,
): Promise<string | undefined> {
  const answer = await googleCall(
    {
      label: LABEL,
      credentials: config.credentials,
      url: `${poolUrl(config)}?updateMask=scaling.manualInstanceCount`,
      method: "PATCH",
      body: {
        scaling: { manualInstanceCount: count },
        ...(read.etag === undefined ? {} : { etag: read.etag }),
      },
    },
    ctx,
  );
  if (!answer.response.ok) {
    const status = (answer.body as { error?: { status?: unknown } } | undefined)
      ?.error?.status;
    if (answer.response.status === 409 || status === "ABORTED") {
      throw new ProviderError(
        `worker pool ${config.workerPool} changed while it was being scaled: the next check reads it again`,
        "transient",
        { platformCode: "ABORTED", status: answer.response.status },
      );
    }
    throw googleError(LABEL, answer.response, answer.body);
  }
  const body = answer.body as OperationAnswer | undefined;
  if (body?.done === true && body.error !== undefined) {
    const code = operationCode(body.error);
    if (code === "RESOURCE_EXHAUSTED" || code === "UNAVAILABLE") return code;
    throw operationError(LABEL, code);
  }
  return undefined;
}

/** Whether a negotiated summon version, `"0.N"`, knows the `at-capacity` answer (0.3 on). */
function answersAtCapacity(summon: string | undefined): boolean {
  const match = summon === undefined ? null : /^0\.(\d+)$/.exec(summon);
  return match === null || Number(match[1]) >= 3;
}

/** The summon facet over a validated config. */
function cloudRunWorkerPoolFacet(
  config: CloudRunWorkerPoolConfig,
  setup: ProviderSetupContext,
): SummonFacet {
  const atCapacity = answersAtCapacity(setup.api.summon);
  const capabilities: SummonCapabilities = {
    style: "scale",
    // A count PATCH takes no idempotency key; the etag guards it instead.
    dedupe: { kind: "none" },
    passes: "lookup",
    bootBudgetMs: config.bootBudgetMs,
    shutdown: {
      signal: "SIGTERM",
      graceMs: CLOUD_RUN_GRACE_MS,
      graceMaxMs: CLOUD_RUN_GRACE_MS,
    },
    // A pool's instances run until the count drops: no lifetime of their own.
    maxLifetimeMs: null,
    enforcesLifetime: false,
    maxCountPerCall: config.maxInstances,
    isolation: { boundary: "microvm", perJob: false, egress: "open" },
  };
  return {
    capabilities,

    summon: async (request, ctx) => {
      const read = await readPool(config, ctx);
      guardSummon(config, read, request);
      // The pool's own count, never the request's target: the controller
      // cannot count a restarted instance, nor tell the pool's from another.
      if (read.current >= config.maxInstances) {
        if (!atCapacity) {
          // An older host does not know at-capacity: wait as a throttle.
          throw new ProviderError(
            `worker pool ${config.workerPool} is at its maxInstances of ${config.maxInstances}`,
            "throttled",
            { retryAfterMs: config.bootBudgetMs },
          );
        }
        return {
          status: "at-capacity",
          reason: "maxInstances",
          retryAfterMs: config.bootBudgetMs,
        };
      }
      const next = Math.min(read.current + request.count, config.maxInstances);
      const full = await setCount(config, ctx, read, next);
      // An operation that already failed for capacity started nothing.
      if (full !== undefined) return { status: "unavailable", reason: full };
      return { status: "started", handles: [config.workerPool] };
    },

    release: async (request, ctx) => {
      const read = await readPool(config, ctx);
      guardRelease(config, read, request);
      if (read.current === request.target) return;
      const full = await setCount(config, ctx, read, request.target);
      if (full !== undefined) throw operationError(LABEL, full);
    },
  };
}

/** The preflight: the token, the pool, its lookup container and the permissions, changing nothing. */
async function cloudRunWorkerPoolValidate(
  config: CloudRunWorkerPoolConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  let pool;
  try {
    pool = await googleCall(
      { label: LABEL, credentials: config.credentials, url: poolUrl(config) },
      ctx,
    );
  } catch (error) {
    if (error instanceof ProviderError && error.kind === "auth") {
      return [{ id: "credentials", status: "fail", detail: error.message }];
    }
    throw error;
  }
  if (!pool.response.ok) {
    const error = googleError(LABEL, pool.response, pool.body);
    if (pool.response.status === 401) {
      return [{ id: "credentials", status: "fail", detail: error.message }];
    }
    return [
      { id: "credentials", status: "pass" },
      {
        id: "worker-pool",
        status: "fail",
        detail:
          pool.response.status === 404
            ? `no worker pool ${config.workerPool} in ${config.project}/${config.region}`
            : error.message,
      },
    ];
  }
  const read = poolFacts(pool.body ?? {});
  const checks: ProviderCheck[] = [
    { id: "credentials", status: "pass" },
    { id: "worker-pool", status: "pass", detail: poolName(config) },
    read.statics === undefined || read.statics === null
      ? {
          id: "lookup",
          status: "fail",
          detail: noLookupContainer(config, read.statics === null).message,
        }
      : { id: "lookup", status: "pass" },
    read.current > config.maxInstances
      ? {
          id: "instances",
          status: "warn",
          detail: `the pool runs ${read.current} instances, above maxInstances ${config.maxInstances}: no summon raises it until it is lower`,
        }
      : { id: "instances", status: "pass", detail: `${read.current} running` },
  ];
  const granted = await googleCall(
    {
      label: LABEL,
      credentials: config.credentials,
      url: `${poolUrl(config)}:testIamPermissions`,
      method: "POST",
      body: { permissions: [...PERMISSIONS] },
    },
    ctx,
  );
  if (!granted.response.ok) {
    checks.push({
      id: "permissions",
      status: "warn",
      detail: `could not be checked: ${googleError(LABEL, granted.response, granted.body).message}`,
    });
    return checks;
  }
  const answered = (granted.body as { permissions?: unknown } | undefined)
    ?.permissions;
  // Held as strings, so the lookup below compares one type.
  const held = new Set(
    Array.isArray(answered)
      ? answered.filter((one): one is string => typeof one === "string")
      : [],
  );
  const missing = PERMISSIONS.filter((one) => !held.has(one));
  checks.push(
    missing.length === 0
      ? { id: "permissions", status: "pass" }
      : {
          id: "permissions",
          status: "fail",
          detail: `missing ${missing.join(", ")}`,
        },
  );
  return checks;
}

/**
 * A compute provider over a Cloud Run worker pool: a summon raises the
 * pool's manual instance count, a release sets it back to zero, and each
 * instance looks its attempt up at boot.
 *
 * ```ts
 * import { cloudRunWorkerPool } from "@bunnery/jobs/providers/google";
 *
 * const jobs = new BunJobs({
 *   driver: { type: "sql", url: process.env.DATABASE_URL! },
 *   summon: [
 *     {
 *       queues: ["emails", "images"],
 *       group: { name: "media", unit: "shared" },
 *       summoner: cloudRunWorkerPool({
 *         project: "my-project",
 *         region: "europe-west1",
 *         workerPool: "jobs-pool",
 *         maxInstances: 10,
 *       }),
 *     },
 *   ],
 * });
 * ```
 *
 * - **Deployed once, with static arguments**: a pool's command line is its
 *   revision's, and changing it makes a revision that replaces running
 *   instances, so no attempt id can reach one. Deploy the pool with
 *   `summonStaticArgs(jobs, "media")` as its worker container's `args` and
 *   a count of 0; each instance calls `lookupSummon(jobs)` at boot.
 * - **Sized from the pool's own count**: a summon reads the pool and sets
 *   `min(current + count, maxInstances)`, never the controller's `target`,
 *   which cannot see a restarted instance or tell the pool's workers from
 *   others. At `maxInstances` it answers `at-capacity` for one `bootBudget`,
 *   at no cost. The change carries the pool's etag, so one made meanwhile is
 *   refused and read again at the next check.
 * - **Guarded**: a summon whose arguments (without the id) are not the
 *   pool's, or a release naming another namespace, group or queues, is a
 *   `misconfigured` `ProviderError`, so two policies never share a pool.
 * - **Isolation is "microvm"**: Cloud Run's second-generation environment,
 *   a microVM per instance, not per job; egress is "open".
 */
export const cloudRunWorkerPool: ComputeProvider<
  CloudRunWorkerPoolOptions,
  CloudRunWorkerPoolConfig,
  true
> = defineComputeProvider<CloudRunWorkerPoolConfig, CloudRunWorkerPoolOptions>({
  name: "@bunnery/jobs:cloud-run-pool",
  version: "0.1.0",
  kind: "cloud-run-pool",
  displayName: "Google Cloud Run worker pools",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#google-cloud-run-worker-pools-cloudrunworkerpool",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: cloudRunWorkerPoolSchema,
  secrets: ["credentials.private_key", "credentials.private_key_id"],
  describe: (config) => ({
    project: config.project,
    region: config.region,
    workerPool: config.workerPool,
    maxInstances: String(config.maxInstances),
    access: accessFact(config.credentials),
  }),
  validate: cloudRunWorkerPoolValidate,
  summon: (config, setup) => cloudRunWorkerPoolFacet(config, setup),
});
