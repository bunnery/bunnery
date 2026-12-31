/** `acaJob`: an Azure Container Apps job execution per summoned unit, through `jobs/start`. */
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
import type { AzureTokenSource } from "../../provider/auth/index";
import type { Issue } from "./shared";
import { toStandardSchema } from "@bunnery/common";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "../../provider/index";
import {
  accessFact,
  armCall,
  armError,
  armErrorCode,
  credentialsOption,
  endpointOption,
  optionalMs,
  optionalString,
  RESOURCE_GROUP,
  RESOURCE_NAME,
  requiredString,
  SUBSCRIPTION,
} from "./shared";

/** What `acaJob` takes. */
export interface AcaJobOptions {
  /** The Azure subscription's id (a GUID) the job is in. */
  subscription: string;
  /** The job's resource group. */
  resourceGroup: string;
  /** The Container Apps job's name: a manual job, whose container runs the worker. */
  job: string;
  /** The container in the job that runs the worker. Required when the job has more than one; with one, it is that one. */
  container?: string;
  /**
   * Where the access token comes from: a client secret, a federated token
   * file, `{ managedIdentity }`, or a function returning a token. Defaults
   * to Azure's chain: `AZURE_CLIENT_SECRET`, `AZURE_FEDERATED_TOKEN_FILE`,
   * then a managed identity.
   */
  credentials?: AzureTokenSource;
  /** Azure Resource Manager's origin, for tests and sovereign clouds. Defaults to `https://management.azure.com`. */
  endpoint?: string;
  /** How long a started execution may take to register its worker before the attempt counts as lost, in ms. Defaults to `180_000`. */
  bootBudget?: number;
}

/** `acaJob`'s validated config. */
export interface AcaJobConfig {
  /** The subscription. */
  readonly subscription: string;
  /** The resource group. */
  readonly resourceGroup: string;
  /** The job. */
  readonly job: string;
  /** The worker's container, or `undefined` for the job's only one. */
  readonly container: string | undefined;
  /** Where the token comes from; `undefined` for the chain. */
  readonly credentials: AzureTokenSource | undefined;
  /** ARM's origin. */
  readonly endpoint: string;
  /** The boot budget, in ms. */
  readonly bootBudgetMs: number;
}

/** The Container Apps API version every call names. */
const API_VERSION = "2026-07-01";

/** The grace after `SIGTERM`, in ms: Kubernetes' default, which Container Apps does not document for jobs. */
const ACA_GRACE_MS = 30_000;

/** The name of the API, in messages. */
const LABEL = "Container Apps";

/** An ARM error code that says the environment has no room: this provider's reading, Azure documents none. */
const NO_CAPACITY = /capacity|insufficient|allocationfailed/i;

/** Validates `acaJob`'s options. */
function validate(
  input: unknown,
): { value: AcaJobConfig } | { issues: Issue[] } {
  if (typeof input !== "object" || input === null) {
    return {
      issues: [{ message: "options are required", path: ["subscription"] }],
    };
  }
  const given = input as Record<string, unknown>;
  const issues: Issue[] = [];
  const subscription = requiredString(
    given,
    "subscription",
    issues,
    SUBSCRIPTION,
    "a subscription id (a GUID)",
  );
  const resourceGroup = requiredString(
    given,
    "resourceGroup",
    issues,
    RESOURCE_GROUP,
    "a resource group's name",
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
  const endpoint = endpointOption(
    given,
    "https://management.azure.com",
    issues,
  );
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
      subscription,
      resourceGroup,
      job,
      container,
      credentials,
      endpoint,
      bootBudgetMs,
    },
  };
}

/** The config schema `acaJob` declares. */
const acaJobSchema: StandardSchemaV1<AcaJobOptions, AcaJobConfig> =
  toStandardSchema<AcaJobOptions, AcaJobConfig>(validate, {
    vendor: "bun-jobs",
  });

/** The job's URL, without the API version. */
function jobUrl(config: AcaJobConfig): string {
  return `${config.endpoint}/subscriptions/${config.subscription}/resourceGroups/${config.resourceGroup}/providers/Microsoft.App/jobs/${config.job}`;
}

/** A URL with the API version. */
function versioned(url: string): string {
  return `${url}?api-version=${API_VERSION}`;
}

/** One environment variable of a container: a value, or a secret's name. */
interface EnvVar {
  /** Its name. */
  name?: unknown;
  /** Its value. */
  value?: unknown;
  /** The name of the job's secret it reads. */
  secretRef?: unknown;
}

/** One container as the job holds it, as far as an execution template takes it. */
interface JobContainer {
  /** The image. */
  image?: unknown;
  /** The container's name. */
  name?: unknown;
  /** Its command (the image's entry point when absent). */
  command?: unknown;
  /** Its arguments (the image's `CMD` when absent). */
  args?: unknown;
  /** Its environment. */
  env?: unknown;
  /** Its CPU and memory. */
  resources?: unknown;
}

/** What `jobs.get` answers, as far as this provider reads it. */
interface JobAnswer {
  /** The job's properties. */
  properties?: {
    /** How it is triggered. */
    configuration?: {
      /** `"Manual"`, `"Schedule"` or `"Event"`. */
      triggerType?: unknown;
      /** How long a replica may run, in seconds. */
      replicaTimeout?: unknown;
    };
    /** The job's template. */
    template?: {
      /** Its containers. */
      containers?: JobContainer[];
      /** Its init containers. */
      initContainers?: JobContainer[];
    };
  };
}

/** A container as an execution template carries it: only the fields the template takes. */
function templateContainer(container: JobContainer): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const key of [
    "image",
    "name",
    "command",
    "args",
    "env",
    "resources",
  ] as const) {
    if (container[key] !== undefined) copy[key] = container[key];
  }
  return copy;
}

/** The job's containers, and the worker's among them, or why there is none. */
function workerOf(
  config: AcaJobConfig,
  answer: JobAnswer | undefined,
): { containers: JobContainer[]; index: number } | string {
  const containers = answer?.properties?.template?.containers ?? [];
  if (config.container !== undefined) {
    const index = containers.findIndex((one) => one.name === config.container);
    return index === -1
      ? `job ${config.job} has no container ${config.container}`
      : { containers, index };
  }
  if (containers.length === 1) return { containers, index: 0 };
  return containers.length === 0
    ? `job ${config.job} has no container`
    : `job ${config.job} has ${containers.length} containers: name the worker's in container`;
}

/**
 * The start body: the job's own template, sent back whole (a start's
 * template replaces the job's), with the summon arguments after the worker
 * container's `args` and the policy's env beside its own. Env is copied as
 * the job holds it, secret references by name.
 */
function startTemplate(
  answer: JobAnswer | undefined,
  worker: { containers: JobContainer[]; index: number },
  request: Pick<SummonRequest, "argv" | "env">,
): unknown {
  const containers = worker.containers.map((one, index) => {
    const copy = templateContainer(one);
    if (index !== worker.index) return copy;
    const args = Array.isArray(one.args) ? (one.args as unknown[]) : [];
    const env = (Array.isArray(one.env) ? (one.env as EnvVar[]) : []).filter(
      (entry) =>
        typeof entry.name !== "string" ||
        !Object.hasOwn(request.env, entry.name),
    );
    return {
      ...copy,
      args: [...args, ...request.argv],
      env: [
        ...env,
        ...Object.entries(request.env).map(([name, value]) => ({
          name,
          value,
        })),
      ],
    };
  });
  const init = answer?.properties?.template?.initContainers;
  return {
    containers,
    ...(Array.isArray(init) && init.length > 0
      ? { initContainers: init.map(templateContainer) }
      : {}),
  };
}

/** What an execution's `get` answers. */
interface ExecutionAnswer {
  /** The execution's name. */
  name?: unknown;
  /** Its properties. */
  properties?: {
    /** `"Running"`, `"Processing"`, `"Stopped"`, `"Degraded"`, `"Failed"`, `"Succeeded"` or `"Unknown"`. */
    status?: unknown;
  };
}

/** Container Apps' execution states, as the controller's. */
const STATES: Readonly<Record<string, UnitStatus["state"]>> = {
  Processing: "pending",
  Running: "running",
  Succeeded: "exited",
  Stopped: "exited",
  Failed: "failed",
  Degraded: "failed",
  Unknown: "unknown",
};

/** The summon facet over a validated config. */
function acaJobFacet(config: AcaJobConfig): SummonFacet {
  const origin = new URL(config.endpoint).origin;
  const capabilities: SummonCapabilities = {
    style: "launch",
    // A start takes no idempotency key: the controller's in-flight marker
    // is the whole guard.
    dedupe: { kind: "none" },
    passes: "argv",
    bootBudgetMs: config.bootBudgetMs,
    shutdown: { signal: "SIGTERM", graceMs: ACA_GRACE_MS },
    // The job's replicaTimeout caps a replica, and a start cannot change
    // it: the policy's maxLifetime must stay under it.
    maxLifetimeMs: null,
    enforcesLifetime: false,
    maxCountPerCall: 1,
    isolation: { boundary: "container", perJob: false, egress: "open" },
  };

  /** One execution's state, by name. */
  const execution = async (
    handle: string,
    name: string,
    ctx: ProviderCallContext,
  ): Promise<UnitStatus> => {
    const answer = await armCall(
      {
        label: LABEL,
        credentials: config.credentials,
        url: versioned(
          `${jobUrl(config)}/executions/${encodeURIComponent(name)}`,
        ),
      },
      ctx,
    );
    if (answer.response.status === 404) return { handle, state: "unknown" };
    if (!answer.response.ok)
      throw armError(LABEL, answer.response, answer.body);
    const status = (answer.body as ExecutionAnswer | undefined)?.properties
      ?.status;
    const state =
      typeof status === "string" && Object.hasOwn(STATES, status)
        ? STATES[status]
        : "unknown";
    return {
      handle,
      state,
      ...(typeof status === "string" && /^[a-z]{1,32}$/i.test(status)
        ? { detail: status }
        : {}),
    };
  };

  return {
    capabilities,

    summon: async (request, ctx) => {
      const job = await armCall(
        {
          label: LABEL,
          credentials: config.credentials,
          url: versioned(jobUrl(config)),
        },
        ctx,
      );
      if (!job.response.ok) throw armError(LABEL, job.response, job.body);
      const answer = job.body as JobAnswer | undefined;
      const worker = workerOf(config, answer);
      if (typeof worker === "string") {
        throw new ProviderError(worker, "misconfigured");
      }
      const started = await armCall(
        {
          label: LABEL,
          credentials: config.credentials,
          url: versioned(`${jobUrl(config)}/start`),
          method: "POST",
          body: startTemplate(answer, worker, request),
        },
        ctx,
      );
      if (!started.response.ok) {
        const code = armErrorCode(started.body);
        if (code !== undefined && NO_CAPACITY.test(code)) {
          return { status: "unavailable", reason: code };
        }
        throw armError(LABEL, started.response, started.body);
      }
      // Accepted, still starting: the handle is where to ask, on ARM's
      // own origin only, since the token goes with every call.
      if (started.response.status === 202) {
        const location = URL.parse(
          started.response.headers.get("location") ?? "",
          config.endpoint,
        );
        if (location === null || location.origin !== origin) {
          throw new ProviderError(
            "Container Apps accepted the start but named no execution on its own origin",
            "transient",
          );
        }
        return {
          status: "started",
          handles: [`${location.pathname}${location.search}`],
        };
      }
      const name = (started.body as ExecutionAnswer | undefined)?.name;
      if (typeof name !== "string" || name === "") {
        throw new ProviderError(
          "Container Apps accepted the start but named no execution",
          "transient",
        );
      }
      return { status: "started", handles: [name] };
    },

    status: async (handles, ctx) => {
      const states: UnitStatus[] = [];
      for (const handle of handles) {
        if (!handle.startsWith("/")) {
          states.push(await execution(handle, handle, ctx));
          continue;
        }
        // A start still being accepted: its operation names the execution
        // once it has one.
        const operation = await armCall(
          {
            label: LABEL,
            credentials: config.credentials,
            url: `${config.endpoint}${handle}`,
          },
          ctx,
        );
        if (operation.response.status === 202) {
          states.push({ handle, state: "pending" });
          continue;
        }
        if (operation.response.status === 404) {
          states.push({ handle, state: "unknown" });
          continue;
        }
        if (!operation.response.ok)
          throw armError(LABEL, operation.response, operation.body);
        const name = (operation.body as ExecutionAnswer | undefined)?.name;
        states.push(
          typeof name === "string" && name !== ""
            ? await execution(handle, name, ctx)
            : { handle, state: "failed" },
        );
      }
      return states;
    },

    cancel: async (handles, ctx) => {
      for (const handle of handles) {
        if (handle.startsWith("/")) continue;
        const answer = await armCall(
          {
            label: LABEL,
            credentials: config.credentials,
            url: versioned(
              `${jobUrl(config)}/executions/${encodeURIComponent(handle)}/stop`,
            ),
            method: "POST",
          },
          ctx,
        );
        // Gone already: nothing left to stop.
        if (answer.response.ok || answer.response.status === 404) continue;
        throw armError(LABEL, answer.response, answer.body);
      }
    },
  };
}

/** The preflight: the token, the job, its trigger and its container, starting nothing. */
async function acaJobValidate(
  config: AcaJobConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  let job;
  try {
    job = await armCall(
      {
        label: LABEL,
        credentials: config.credentials,
        url: versioned(jobUrl(config)),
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
    const error = armError(LABEL, job.response, job.body);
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
            ? `no job ${config.job} in resource group ${config.resourceGroup}`
            : error.message,
      },
    ];
  }
  const answer = job.body as JobAnswer | undefined;
  const checks: ProviderCheck[] = [
    { id: "credentials", status: "pass" },
    { id: "job", status: "pass", detail: config.job },
  ];
  const trigger = answer?.properties?.configuration?.triggerType;
  checks.push(
    trigger === "Manual"
      ? { id: "trigger", status: "pass" }
      : {
          id: "trigger",
          status: "warn",
          detail: `job ${config.job} is triggered by ${typeof trigger === "string" ? trigger : "an unknown trigger"}, not Manual: it may also start on its own`,
        },
  );
  const worker = workerOf(config, answer);
  checks.push(
    typeof worker === "string"
      ? { id: "container", status: "fail", detail: worker }
      : { id: "container", status: "pass" },
  );
  const timeout = answer?.properties?.configuration?.replicaTimeout;
  if (typeof timeout === "number") {
    checks.push({
      id: "replica-timeout",
      status: "pass",
      detail: `a replica may run ${timeout} s: keep the policy's maxLifetime under it`,
    });
  }
  return checks;
}

/**
 * A compute provider that starts an Azure Container Apps job execution per
 * summoned unit, through `jobs/start`.
 *
 * ```ts
 * import { acaJob } from "@bunnery/jobs/providers/azure";
 *
 * const jobs = new BunJobs({
 *   driver: { type: "sql", url: process.env.DATABASE_URL! },
 *   summon: {
 *     emails: {
 *       summoner: acaJob({
 *         subscription: "00000000-0000-0000-0000-000000000000",
 *         resourceGroup: "jobs",
 *         job: "jobs-worker",
 *       }),
 *     },
 *   },
 * });
 * ```
 *
 * - **The job's own template is sent back whole**, since a start's template
 *   replaces the job's: the summon arguments follow the worker container's
 *   `args`, and the policy's `env` joins its own, secret references copied
 *   by name.
 * - **Scope the identity to this one job.** It reads the job's template, and
 *   an identity that can start a job can reference the job's secrets by
 *   name.
 * - **One execution per start**: the job's own parallelism sets its replicas.
 * - **No dedupe**: a start takes no idempotency key, so the controller's
 *   in-flight marker is the only guard.
 * - **Isolation is "container"**: replicas share a node's kernel. Not per
 *   job, and egress is "open".
 */
export const acaJob: ComputeProvider<AcaJobOptions, AcaJobConfig, true> =
  defineComputeProvider<AcaJobConfig, AcaJobOptions>({
    name: "@bunnery/jobs:aca",
    version: "0.1.0",
    kind: "aca",
    displayName: "Azure Container Apps jobs",
    homepage:
      "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#azure-container-apps-jobs-acajob",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      summon: COMPUTE_PROVIDER_API.summon,
    },
    config: acaJobSchema,
    secrets: ["credentials.clientSecret"],
    describe: (config) => ({
      subscription: config.subscription,
      resourceGroup: config.resourceGroup,
      job: config.job,
      ...(config.container === undefined
        ? {}
        : { container: config.container }),
      access: accessFact(config.credentials),
    }),
    validate: acaJobValidate,
    summon: (config) => acaJobFacet(config),
  });
