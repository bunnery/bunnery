/** `renderJob`: a Render one-off job per summoned unit, on an existing service's build. */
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
import type { Issue } from "./shared";
import process from "node:process";
import { toStandardSchema } from "@bunnery/common";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "../../provider/index";
import {
  endpointOption,
  optionalMs,
  optionalString,
  renderCall,
  renderError,
  renderErrorCode,
  requiredString,
  startCommand,
} from "./shared";

/** What `renderJob` takes. */
export interface RenderJobOptions {
  /**
   * The base service's id: `srv-…` for a web service, private service or
   * background worker, `crn-…` for a cron job. Each job runs the service's
   * last successful build, with its environment as it is when the job starts.
   */
  service: string;
  /**
   * The start command the summon arguments follow, e.g. `"bun worker.ts"`:
   * a worker file that calls `runSummoned`. One line.
   */
  command: string;
  /**
   * The Render API key, sent as a bearer token. Defaults to the
   * `RENDER_API_KEY` environment variable, read once, when the provider is
   * configured.
   */
  apiKey?: string;
  /** The compute plan each job runs on, sent as `planId`. Defaults to the base service's own plan. */
  plan?: string;
  /** The API's base URL, for tests. Defaults to `https://api.render.com/v1`. */
  endpoint?: string;
  /** How long a started job may take to register its worker before the attempt counts as lost, in ms. Defaults to `180_000`. */
  bootBudget?: number;
}

/** `renderJob`'s validated config. */
export interface RenderJobConfig {
  /** The base service's id. */
  readonly service: string;
  /** The start command, before the summon arguments. */
  readonly command: string;
  /** The API key. */
  readonly apiKey: string;
  /** Where the key came from, for `describe()`. */
  readonly apiKeyFrom: "option" | "RENDER_API_KEY";
  /** The plan, or `undefined` for the service's own. */
  readonly plan: string | undefined;
  /** The API's base URL. */
  readonly endpoint: string;
  /** The boot budget, in ms. */
  readonly bootBudgetMs: number;
}

/** A base service's id: a cron job's (`crn-`) or any other service's (`srv-`). */
const SERVICE = /^(?:srv|crn)-[a-z0-9]{1,64}$/;

/** A plan's id: lower-case letters, digits and hyphens (`starter`, `plan-srv-004`). */
const PLAN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A job's id as a path segment: Render's are `job-` and 20 letters and digits. */
const JOB = /^[\w-]{1,64}$/;

/** A command that a shell would cut, or that is empty. */
const NOT_ONE_LINE = /[\0\n\r]/;

/** The grace after `SIGTERM`, in ms: a Render service's default shutdown delay. */
const RENDER_GRACE_MS = 30_000;

/** The most a Render service's shutdown delay can be raised to, in ms. */
const RENDER_GRACE_MAX_MS = 300_000;

/** How long a one-off job may run before Render terminates it, in ms: 30 days. */
const RENDER_MAX_JOB_MS = 30 * 24 * 60 * 60 * 1_000;

/** An error code that says there is no room to start the job: this provider's reading, Render documents none. */
const NO_CAPACITY = /capacity|insufficient.?resources/i;

/** Validates `renderJob`'s options, reading `RENDER_API_KEY` when no key is given. */
function validate(
  input: unknown,
): { value: RenderJobConfig } | { issues: Issue[] } {
  if (typeof input !== "object" || input === null) {
    return { issues: [{ message: "options are required", path: ["service"] }] };
  }
  const given = input as Record<string, unknown>;
  const issues: Issue[] = [];
  const service = requiredString(
    given,
    "service",
    issues,
    SERVICE,
    "a service id: srv-… or crn-…",
  );
  let command = "";
  if (typeof given.command !== "string" || given.command.trim() === "") {
    issues.push({ message: "command is required", path: ["command"] });
  } else if (NOT_ONE_LINE.test(given.command)) {
    issues.push({
      message:
        "command must be one line: the start command the summon arguments follow",
      path: ["command"],
    });
  } else {
    command = given.command.trim();
  }

  let apiKey = "";
  let apiKeyFrom: RenderJobConfig["apiKeyFrom"] = "option";
  if (given.apiKey !== undefined) {
    if (typeof given.apiKey === "string" && given.apiKey !== "") {
      apiKey = given.apiKey;
    } else {
      issues.push({
        message: "apiKey must be a non-empty string",
        path: ["apiKey"],
      });
    }
  } else {
    const fromEnv = process.env.RENDER_API_KEY;
    if (fromEnv === undefined || fromEnv === "") {
      issues.push({
        message: "apiKey is required: pass it, or set RENDER_API_KEY",
        path: ["apiKey"],
      });
    } else {
      apiKey = fromEnv;
      apiKeyFrom = "RENDER_API_KEY";
    }
  }

  const plan = optionalString(
    given,
    "plan",
    issues,
    PLAN,
    "a plan id: lower-case letters, digits and hyphens",
  );
  const endpoint = endpointOption(given, "https://api.render.com/v1", issues);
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
      service,
      command,
      apiKey,
      apiKeyFrom,
      plan,
      endpoint,
      bootBudgetMs,
    },
  };
}

/** The config schema `renderJob` declares. */
const renderJobSchema: StandardSchemaV1<RenderJobOptions, RenderJobConfig> =
  toStandardSchema<RenderJobOptions, RenderJobConfig>(validate, {
    vendor: "bun-jobs",
  });

/** The service's jobs URL. */
function jobsUrl(config: RenderJobConfig): string {
  return `${config.endpoint}/services/${config.service}/jobs`;
}

/** Refuses a policy env: a job's environment is its base service's. */
function refuseEnv(request: Pick<SummonRequest, "env">): void {
  if (Object.keys(request.env).length > 0) {
    throw new ProviderError(
      "a Render job's environment is its base service's: set the policy's env on the service instead",
      "misconfigured",
    );
  }
}

/** What a job's create, retrieve and cancel answer, as far as this provider reads it. */
interface JobAnswer {
  /** The job's id. */
  id?: unknown;
  /** `pending`, `running`, `succeeded`, `failed` or `canceled`. */
  status?: unknown;
}

/** Render's job states, as the controller's. */
const STATES: Readonly<Record<string, UnitStatus["state"]>> = {
  pending: "pending",
  running: "running",
  succeeded: "exited",
  canceled: "exited",
  failed: "failed",
};

/** The summon facet over a validated config. */
function renderJobFacet(config: RenderJobConfig): SummonFacet {
  const capabilities: SummonCapabilities = {
    style: "launch",
    // A job takes no idempotency key: the controller's in-flight marker is
    // the whole guard.
    dedupe: { kind: "none" },
    passes: "argv",
    bootBudgetMs: config.bootBudgetMs,
    // Render's documented shutdown is a service's: SIGTERM, then SIGKILL
    // after the shutdown delay. Whether a cancel uses it is not documented.
    shutdown: {
      signal: "SIGTERM",
      graceMs: RENDER_GRACE_MS,
      graceMaxMs: RENDER_GRACE_MAX_MS,
    },
    // Render ends a job after 30 days; a start cannot set a shorter cap.
    maxLifetimeMs: RENDER_MAX_JOB_MS,
    enforcesLifetime: false,
    maxCountPerCall: 1,
    isolation: { boundary: "container", perJob: false, egress: "open" },
  };

  return {
    capabilities,

    // Checked when the controller binds, so a policy with env is refused
    // before anything is started.
    preflight: (request) => {
      refuseEnv(request);
    },

    summon: async (request, ctx) => {
      refuseEnv(request);
      const created = await renderCall(
        {
          apiKey: config.apiKey,
          url: jobsUrl(config),
          method: "POST",
          body: {
            startCommand: startCommand(config.command, request.argv),
            ...(config.plan === undefined ? {} : { planId: config.plan }),
          },
        },
        ctx,
      );
      if (!created.response.ok) {
        const code = renderErrorCode(created.body);
        if (code !== undefined && NO_CAPACITY.test(code)) {
          return { status: "unavailable", reason: code };
        }
        throw renderError(created.response, created.body, ctx.now());
      }
      const id = (created.body as JobAnswer | undefined)?.id;
      if (typeof id !== "string" || !JOB.test(id)) {
        throw new ProviderError(
          "Render accepted the job but named none",
          "transient",
        );
      }
      return { status: "started", handles: [id] };
    },

    status: async (handles, ctx) => {
      const states: UnitStatus[] = [];
      for (const handle of handles) {
        if (!JOB.test(handle)) {
          states.push({ handle, state: "unknown" });
          continue;
        }
        const answer = await renderCall(
          { apiKey: config.apiKey, url: `${jobsUrl(config)}/${handle}` },
          ctx,
        );
        if (answer.response.status === 404) {
          states.push({ handle, state: "unknown" });
          continue;
        }
        if (!answer.response.ok) {
          throw renderError(answer.response, answer.body, ctx.now());
        }
        const status = (answer.body as JobAnswer | undefined)?.status;
        const known =
          typeof status === "string" && Object.hasOwn(STATES, status);
        states.push({
          handle,
          state: known ? STATES[status] : "unknown",
          ...(known ? { detail: status } : {}),
        });
      }
      return states;
    },

    cancel: async (handles, ctx) => {
      for (const handle of handles) {
        if (!JOB.test(handle)) continue;
        const answer = await renderCall(
          {
            apiKey: config.apiKey,
            url: `${jobsUrl(config)}/${handle}/cancel`,
            method: "POST",
          },
          ctx,
        );
        // Gone already: nothing left to stop.
        if (answer.response.ok || answer.response.status === 404) continue;
        throw renderError(answer.response, answer.body, ctx.now());
      }
    },
  };
}

/** What retrieving a service answers, as far as `validate()` reads it. */
interface ServiceAnswer {
  /** `static_site`, `web_service`, `private_service`, `background_worker` or `cron_job`. */
  type?: unknown;
  /** `suspended` or `not_suspended`. */
  suspended?: unknown;
}

/** The preflight: the key and the service, starting nothing. */
async function renderJobValidate(
  config: RenderJobConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  const answer = await renderCall(
    {
      apiKey: config.apiKey,
      url: `${config.endpoint}/services/${config.service}`,
    },
    ctx,
  );
  if (!answer.response.ok) {
    const error = renderError(answer.response, answer.body, ctx.now());
    if (error.kind === "auth") {
      return [{ id: "apiKey", status: "fail", detail: error.message }];
    }
    return [
      { id: "apiKey", status: "pass" },
      {
        id: "service",
        status: "fail",
        detail:
          answer.response.status === 404
            ? `no service ${config.service}`
            : error.message,
      },
    ];
  }
  const service = answer.body as ServiceAnswer | undefined;
  const checks: ProviderCheck[] = [{ id: "apiKey", status: "pass" }];
  checks.push(
    service?.type === "static_site"
      ? {
          id: "service",
          status: "fail",
          detail: `service ${config.service} is a static site, which cannot run a job`,
        }
      : { id: "service", status: "pass", detail: config.service },
  );
  if (service?.suspended === "suspended") {
    checks.push({
      id: "suspended",
      status: "warn",
      detail: `service ${config.service} is suspended: its jobs may not start`,
    });
  }
  return checks;
}

/**
 * A compute provider that starts a Render one-off job per summoned unit, on
 * an existing service's last successful build.
 *
 * ```ts
 * import { renderJob } from "@bunnery/jobs/providers/render";
 *
 * const jobs = new BunJobs({
 *   driver: { type: "sql", url: process.env.DATABASE_URL! },
 *   summon: {
 *     emails: {
 *       summoner: renderJob({ service: "srv-cph1rs3idesc73a2b2mg", command: "bun worker.ts" }),
 *     },
 *   },
 * });
 * ```
 *
 * - **The summon arguments follow `command`** in the job's `startCommand`,
 *   each a word of its own: plain words, which read the same whether or not
 *   a shell runs the command.
 * - **The environment is the service's**, as it is when the job starts, so a
 *   policy's `env` is refused.
 * - **The build is the service's last successful one**: a failed deploy
 *   leaves summoned workers on the previous code.
 * - **No dedupe**: a job takes no idempotency key, so the controller's
 *   in-flight marker is the only guard.
 * - **Isolation is "container"**. Not per job, and egress is "open".
 */
export const renderJob: ComputeProvider<
  RenderJobOptions,
  RenderJobConfig,
  true
> = defineComputeProvider<RenderJobConfig, RenderJobOptions>({
  name: "@bunnery/jobs:render",
  version: "0.1.0",
  kind: "render",
  displayName: "Render one-off jobs",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#render-one-off-jobs-renderjob",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: renderJobSchema,
  secrets: ["apiKey"],
  describe: (config) => ({
    service: config.service,
    command: config.command,
    ...(config.plan === undefined ? {} : { plan: config.plan }),
    apiAccess: config.apiKeyFrom,
  }),
  validate: renderJobValidate,
  summon: (config) => renderJobFacet(config),
});
