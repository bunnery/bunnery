/** `cloudRunJob`: a Cloud Run job execution per summoned unit, through `jobs.run`. */
import type {
  ComputeProvider,
  ProviderCallContext,
  ProviderCheck,
  StandardSchemaV1,
  SummonCapabilities,
  SummonFacet,
  SummonRequest,
  UnitStatus,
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
  optionalString,
  PROJECT,
  REGION,
  requiredString,
  RESOURCE_NAME,
} from "./shared";

/** What `cloudRunJob` takes. */
export interface CloudRunJobOptions {
  /** The Google Cloud project's id (or number) the job is in. */
  project: string;
  /** The job's region, e.g. `"europe-west1"`. */
  region: string;
  /** The Cloud Run job's name. Its container image's entry point must start the worker, since the summon arguments become the container's `args`. */
  job: string;
  /** The container in the job that runs the worker. Required when the job has more than one; with one, it is that one. */
  container?: string;
  /**
   * Where the access token comes from: a service-account key, `{ metadata:
   * true }`, or a function returning a token. Defaults to Google's chain:
   * `GOOGLE_APPLICATION_CREDENTIALS`, then the metadata server.
   */
  credentials?: GoogleTokenSource;
  /** The Cloud Run Admin API's origin, for tests. Defaults to `https://run.googleapis.com`. */
  endpoint?: string;
  /** How long a started execution may take to register its worker before the attempt counts as lost, in ms. Defaults to `180_000`. */
  bootBudget?: number;
}

/** `cloudRunJob`'s validated config. */
export interface CloudRunJobConfig {
  /** The project. */
  readonly project: string;
  /** The region. */
  readonly region: string;
  /** The job. */
  readonly job: string;
  /** The worker's container, or `undefined` for the job's only one. */
  readonly container: string | undefined;
  /** Where the token comes from; `undefined` for the chain. */
  readonly credentials: GoogleTokenSource | undefined;
  /** The API's origin. */
  readonly endpoint: string;
  /** The boot budget, in ms. */
  readonly bootBudgetMs: number;
}

/** Cloud Run's cap on a task's timeout: 168 hours. */
const CLOUD_RUN_MAX_TIMEOUT_MS = 168 * 3_600_000;

/** Cloud Run's grace between `SIGTERM` and `SIGKILL`, fixed by the platform. */
const CLOUD_RUN_GRACE_MS = 10_000;

/** The most tasks one execution may have. */
const CLOUD_RUN_MAX_TASKS = 10_000;

/** The name of the API, in messages. */
const LABEL = "Cloud Run";

/** The permissions `validate()` asks for: running with overrides, then following and stopping executions. */
const PERMISSIONS = [
  "run.jobs.runWithOverrides",
  "run.executions.get",
  "run.executions.cancel",
] as const;

/** Validates `cloudRunJob`'s options. */
function validate(
  input: unknown,
): { value: CloudRunJobConfig } | { issues: Issue[] } {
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
  const job = requiredString(
    given,
    "job",
    issues,
    RESOURCE_NAME,
    "a job name: lower-case letters, digits and hyphens",
  );
  const container = optionalString(
    given,
    "container",
    issues,
    RESOURCE_NAME,
    "a container name: lower-case letters, digits and hyphens",
  );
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
      job,
      container,
      credentials,
      endpoint,
      bootBudgetMs,
    },
  };
}

/** The config schema `cloudRunJob` declares. */
const cloudRunJobSchema: StandardSchemaV1<
  CloudRunJobOptions,
  CloudRunJobConfig
> = toStandardSchema<CloudRunJobOptions, CloudRunJobConfig>(validate, {
  vendor: "bun-jobs",
});

/** The job's resource name. */
function jobName(config: CloudRunJobConfig): string {
  return `projects/${config.project}/locations/${config.region}/jobs/${config.job}`;
}

/** A resource's URL under the API's `v2`. */
function urlOf(config: CloudRunJobConfig, name: string): string {
  return `${config.endpoint}/v2/${name}`;
}

/** The same call, throwing the mapped `ProviderError` unless Cloud Run answered OK. */
async function callOk(
  config: CloudRunJobConfig,
  ctx: ProviderCallContext,
  url: string,
  method = "GET",
  body?: unknown,
): Promise<unknown> {
  const answer = await googleCall(
    { label: LABEL, credentials: config.credentials, url, method, body },
    ctx,
  );
  if (!answer.response.ok)
    throw googleError(LABEL, answer.response, answer.body);
  return answer.body;
}

/**
 * The `jobs.run` body: the summon arguments as the container's `args` (after
 * its image's entry point), the policy's env, `count` as the task count, and
 * the lifetime as each task's timeout.
 */
function runBody(
  config: CloudRunJobConfig,
  request: Pick<SummonRequest, "argv" | "env" | "count" | "maxLifetimeMs">,
): unknown {
  return {
    overrides: {
      containerOverrides: [
        {
          ...(config.container === undefined ? {} : { name: config.container }),
          args: [...request.argv],
          env: Object.entries(request.env).map(([name, value]) => ({
            name,
            value,
          })),
        },
      ],
      taskCount: request.count,
      ...(Number.isFinite(request.maxLifetimeMs) && request.maxLifetimeMs > 0
        ? { timeout: `${Math.ceil(request.maxLifetimeMs / 1_000)}s` }
        : {}),
    },
  };
}

/** What `jobs.run` answers: a long-running operation whose metadata is the execution. */
interface RunAnswer {
  /** The operation's name. */
  name?: unknown;
  /** Whether it already finished. */
  done?: unknown;
  /** Its error, when it already failed. */
  error?: unknown;
  /** The execution it created. */
  metadata?: {
    /** The execution's name: the handle. */
    name?: unknown;
  };
}

/** A Cloud Run execution, as `executions.get` answers it. */
interface ExecutionAnswer {
  /** When the execution finished, once it has. */
  completionTime?: unknown;
  /** Its tasks running now. */
  runningCount?: unknown;
  /** Its tasks that failed, after retries. */
  failedCount?: unknown;
  /** Its tasks that were cancelled. */
  cancelledCount?: unknown;
  /** Its conditions; the `"Completed"` one says why it ended. */
  conditions?: {
    /** The condition's type. */
    type?: unknown;
    /** Why the execution ended: `"NON_ZERO_EXIT_CODE"`, `"CANCELLED"`, … */
    executionReason?: unknown;
  }[];
}

/** What a long-running operation answers. */
interface OperationAnswer {
  /** Whether it finished. */
  done?: unknown;
  /** Its error, when it failed. */
  error?: unknown;
  /** Its result, when it succeeded: the execution. */
  response?: {
    /** The execution's name. */
    name?: unknown;
  };
}

/** What comes before an execution's id in its name. */
const EXECUTIONS = "/executions/";

/** What an operation's name holds. */
const OPERATIONS = "/operations/";

/** An execution's name, from its id. */
function executionName(config: CloudRunJobConfig, id: string): string {
  return `${jobName(config)}${EXECUTIONS}${id}`;
}

/** Cloud Run's reasons, shown as a unit's detail: secret-free and code-shaped. */
const REASON = /^[A-Z][A-Z_]{0,63}$/;

/** Whether a count field is a positive number. */
function positive(value: unknown): boolean {
  return typeof value === "number" && value > 0;
}

/** One execution's state, from what `executions.get` answered. */
function executionStatus(handle: string, body: ExecutionAnswer): UnitStatus {
  const reason = body.conditions?.find(
    (one) => one.type === "Completed",
  )?.executionReason;
  const detail =
    typeof reason === "string" && REASON.test(reason) ? { detail: reason } : {};
  if (typeof body.completionTime === "string" && body.completionTime !== "") {
    return {
      handle,
      state:
        positive(body.failedCount) || positive(body.cancelledCount)
          ? "failed"
          : "exited",
      ...detail,
    };
  }
  return {
    handle,
    state: positive(body.runningCount) ? "running" : "pending",
    ...detail,
  };
}

/** The summon facet over a validated config. */
function cloudRunJobFacet(config: CloudRunJobConfig): SummonFacet {
  const capabilities: SummonCapabilities = {
    style: "launch",
    // `jobs.run` takes no idempotency key: the controller's in-flight
    // marker is the whole guard.
    dedupe: { kind: "none" },
    passes: "argv",
    bootBudgetMs: config.bootBudgetMs,
    shutdown: {
      signal: "SIGTERM",
      graceMs: CLOUD_RUN_GRACE_MS,
      graceMaxMs: CLOUD_RUN_GRACE_MS,
    },
    maxLifetimeMs: CLOUD_RUN_MAX_TIMEOUT_MS,
    enforcesLifetime: true,
    maxCountPerCall: CLOUD_RUN_MAX_TASKS,
    isolation: { boundary: "microvm", perJob: false, egress: "open" },
  };
  return {
    capabilities,

    summon: async (request, ctx) => {
      const body = (await callOk(
        config,
        ctx,
        `${urlOf(config, jobName(config))}:run`,
        "POST",
        runBody(config, request),
      )) as RunAnswer | undefined;
      // An operation that has already failed started nothing: out of
      // capacity is an answer, anything else its error.
      if (body?.done === true && body.error !== undefined) {
        const code = operationCode(body.error);
        if (code === "RESOURCE_EXHAUSTED" || code === "UNAVAILABLE") {
          return { status: "unavailable", reason: code };
        }
        throw operationError(LABEL, code);
      }
      // The execution's id is the handle; an answer that names only the
      // operation is followed through it.
      const execution = body?.metadata?.name;
      const operation = body?.name;
      const handle =
        typeof execution === "string" && execution.includes(EXECUTIONS)
          ? execution.slice(
              execution.lastIndexOf(EXECUTIONS) + EXECUTIONS.length,
            )
          : typeof operation === "string" && operation.includes(OPERATIONS)
            ? operation
            : undefined;
      if (handle === undefined || handle === "") {
        throw new ProviderError(
          "Cloud Run accepted the run but named no execution",
          "transient",
        );
      }
      return { status: "started", handles: [handle] };
    },

    status: async (handles, ctx) => {
      const states: UnitStatus[] = [];
      for (const handle of handles) {
        let name = executionName(config, handle);
        if (handle.includes(OPERATIONS)) {
          const operation = (await callOk(
            config,
            ctx,
            urlOf(config, handle),
          )) as OperationAnswer | undefined;
          if (operation?.done !== true) {
            states.push({ handle, state: "pending" });
            continue;
          }
          const created = operation.response?.name;
          if (operation.error !== undefined || typeof created !== "string") {
            states.push({ handle, state: "failed" });
            continue;
          }
          name = created;
        }
        const answer = await googleCall(
          {
            label: LABEL,
            credentials: config.credentials,
            url: urlOf(config, name),
          },
          ctx,
        );
        if (answer.response.status === 404) {
          states.push({ handle, state: "unknown" });
          continue;
        }
        if (!answer.response.ok)
          throw googleError(LABEL, answer.response, answer.body);
        states.push(
          executionStatus(handle, (answer.body ?? {}) as ExecutionAnswer),
        );
      }
      return states;
    },

    cancel: async (handles, ctx) => {
      for (const handle of handles) {
        if (handle.includes(OPERATIONS)) continue;
        const answer = await googleCall(
          {
            label: LABEL,
            credentials: config.credentials,
            url: `${urlOf(config, executionName(config, handle))}:cancel`,
            method: "POST",
            body: {},
          },
          ctx,
        );
        // Gone already, or finished: nothing left to stop.
        if (
          answer.response.ok ||
          answer.response.status === 404 ||
          (answer.body as { error?: { status?: unknown } } | undefined)?.error
            ?.status === "FAILED_PRECONDITION"
        ) {
          continue;
        }
        throw googleError(LABEL, answer.response, answer.body);
      }
    },
  };
}

/** What `jobs.get` answers, as far as the checks read it. */
interface JobAnswer {
  /** The execution template. */
  template?: {
    /** The task template. */
    template?: {
      /** The task's containers. */
      containers?: {
        /** The container's name. */
        name?: unknown;
      }[];
    };
  };
}

/** The preflight: the token, the job, its container and the permissions, starting nothing. */
async function cloudRunJobValidate(
  config: CloudRunJobConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  let job;
  try {
    job = await googleCall(
      {
        label: LABEL,
        credentials: config.credentials,
        url: urlOf(config, jobName(config)),
      },
      ctx,
    );
  } catch (error) {
    if (error instanceof ProviderError && error.kind === "auth") {
      return [{ id: "credentials", status: "fail", detail: error.message }];
    }
    throw error;
  }
  if (!job.response.ok) {
    const error = googleError(LABEL, job.response, job.body);
    if (job.response.status === 401) {
      return [{ id: "credentials", status: "fail", detail: error.message }];
    }
    return [
      { id: "credentials", status: "pass" },
      {
        id: "job",
        status: "fail",
        detail:
          job.response.status === 404
            ? `no job ${config.job} in ${config.project}/${config.region}`
            : error.message,
      },
    ];
  }
  const checks: ProviderCheck[] = [
    { id: "credentials", status: "pass" },
    { id: "job", status: "pass", detail: jobName(config) },
  ];
  const names = (
    (job.body as JobAnswer | undefined)?.template?.template?.containers ?? []
  )
    .map((one) => one.name)
    .filter((name): name is string => typeof name === "string");
  if (config.container !== undefined && !names.includes(config.container)) {
    checks.push({
      id: "container",
      status: "fail",
      detail: `job ${config.job} has no container ${config.container}`,
    });
  } else if (config.container === undefined && names.length > 1) {
    checks.push({
      id: "container",
      status: "fail",
      detail: `job ${config.job} has ${names.length} containers: name the worker's in container`,
    });
  } else {
    checks.push({ id: "container", status: "pass" });
  }
  const granted = await googleCall(
    {
      label: LABEL,
      credentials: config.credentials,
      url: `${urlOf(config, jobName(config))}:testIamPermissions`,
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
  const held = (granted.body as { permissions?: unknown } | undefined)
    ?.permissions;
  const missing = PERMISSIONS.filter(
    (one) => !(Array.isArray(held) && held.includes(one)),
  );
  checks.push(
    missing.length === 0
      ? { id: "permissions", status: "pass" }
      : {
          id: "permissions",
          status: missing.includes("run.jobs.runWithOverrides")
            ? "fail"
            : "warn",
          detail: `missing ${missing.join(", ")}`,
        },
  );
  return checks;
}

/**
 * A compute provider that runs a Cloud Run job execution per summoned unit,
 * through `jobs.run` with overrides.
 *
 * ```ts
 * import { cloudRunJob } from "@bunnery/jobs/providers/google";
 *
 * const jobs = new BunJobs({
 *   driver: { type: "sql", url: process.env.DATABASE_URL! },
 *   summon: {
 *     emails: {
 *       summoner: cloudRunJob({
 *         project: "my-project",
 *         region: "europe-west1",
 *         job: "jobs-worker",
 *       }),
 *     },
 *   },
 * });
 * ```
 *
 * - **The image's entry point starts the worker**: the summon arguments
 *   become the container's `args` (`overrides.containerOverrides[].args`),
 *   and the policy's `env` its environment. Running with overrides needs
 *   `run.jobs.runWithOverrides`.
 * - **`count` is the execution's task count**, up to 10,000: every task gets
 *   the same arguments, so it is one shared unit.
 * - **`maxLifetime` is each task's timeout**, at most 168 hours.
 * - **No dedupe**: `jobs.run` takes no idempotency key, so the controller's
 *   in-flight marker is the only guard.
 * - **Isolation is "microvm"**: jobs run on Cloud Run's second-generation
 *   environment, a microVM per instance. Not per job, and egress is "open".
 */
export const cloudRunJob: ComputeProvider<
  CloudRunJobOptions,
  CloudRunJobConfig,
  true
> = defineComputeProvider<CloudRunJobConfig, CloudRunJobOptions>({
  name: "@bunnery/jobs:cloud-run",
  version: "0.1.0",
  kind: "cloud-run",
  displayName: "Google Cloud Run jobs",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#google-cloud-run-jobs-cloudrunjob",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: cloudRunJobSchema,
  secrets: ["credentials.private_key", "credentials.private_key_id"],
  describe: (config) => ({
    project: config.project,
    region: config.region,
    job: config.job,
    ...(config.container === undefined ? {} : { container: config.container }),
    access: accessFact(config.credentials),
  }),
  validate: cloudRunJobValidate,
  summon: (config) => cloudRunJobFacet(config),
});
