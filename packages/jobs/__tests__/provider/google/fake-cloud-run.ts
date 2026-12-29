import type {
  FakePlatform,
  FakePlatformState,
  FakeUnit,
} from "../../../lib/provider/testing/index";
import { fakePlatform } from "../../../lib/provider/testing/index";

/**
 * A fake of the Cloud Run Admin API v2, for `cloudRunJob`: `jobs.get`,
 * `jobs.run`, `jobs.testIamPermissions`, `executions.get`,
 * `executions.cancel` and `operations.get`, each failure rendered as Google
 * renders one (`{ "error": { code, message, status, details } }`, with
 * `ErrorInfo` and `RetryInfo` details where Google documents them).
 *
 * It follows Google's documentation, not a live call: `jobs.run` answers a
 * long-running operation whose `metadata` is the execution; an operation
 * that has already failed (`done` with an `error`) is this fake's reading
 * of a run the platform could not start.
 */

/** The bearer token the fake accepts. A test value, not a token. */
export const FAKE_GOOGLE_TOKEN = "fake-google-token-not-a-real-token";

/** The project, region and job it knows. */
export const FAKE_PROJECT = "jobs-project";

/** The region the job is in. */
export const FAKE_REGION = "europe-west1";

/** The job's name. */
export const FAKE_JOB = "jobs-worker";

/** The worker container of {@link FAKE_JOB}. */
export const FAKE_CONTAINER = "worker";

/** The job's resource name. */
export const FAKE_JOB_NAME = `projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/jobs/${FAKE_JOB}`;

/** What one `jobs.run` was sent. */
export interface FakeRun {
  /** The container overrides' `name`, if any. */
  container?: string;
  /** The `args` override. */
  args: string[];
  /** The `env` override, as a record. */
  env: Record<string, string>;
  /** The `taskCount` override. */
  taskCount?: number;
  /** The `timeout` override, e.g. `"5432s"`. */
  timeout?: string;
}

/** One execution the fake holds. */
interface FakeExecution {
  /** Its units, one per task. */
  units: string[];
  /** Whether it was cancelled. */
  cancelled: boolean;
}

/** What the fake saw, and how a test steers it. */
export interface FakeCloudRun {
  /** The fake, for the kit. */
  platform: FakePlatform;
  /** Every `jobs.run` body, in order. */
  runs: FakeRun[];
  /** Every call, as `METHOD /path`, in order. */
  calls: string[];
  /** Every `Authorization` header sent, in order. */
  authorizations: string[];
  /** The executions, by name. */
  executions: Map<string, FakeExecution>;
  /** Every body the token endpoint received, in order. */
  tokenRequests: string[];
}

/** A Google error answer. */
function googleError(
  status: number,
  code: string,
  details: unknown[] = [],
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    {
      error: {
        code: status,
        message: `fake Cloud Run: ${code}`,
        status: code,
        ...(details.length === 0 ? {} : { details }),
      },
    },
    { status, headers },
  );
}

/** An `ErrorInfo` detail. */
function errorInfo(reason: string): Record<string, unknown> {
  return {
    "@type": "type.googleapis.com/google.rpc.ErrorInfo",
    reason,
    domain: "googleapis.com",
  };
}

/** A `RetryInfo` detail. */
function retryInfo(ms: number): Record<string, unknown> {
  return {
    "@type": "type.googleapis.com/google.rpc.RetryInfo",
    retryDelay: `${Math.ceil(ms / 1_000)}s`,
  };
}

/** The job's resource path, under `/v2/`. */
const JOB_PATH = `/v2/${FAKE_JOB_NAME}`;

/** An execution's or an operation's path under the job's location. */
const UNDER_LOCATION = new RegExp(
  `^/v2/(projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/(?:jobs/${FAKE_JOB}/executions|operations)/[a-z0-9-]+)(:cancel)?$`,
);

/** Starts the fake on a free port. Close it after the test. */
export async function cloudRunFake(
  options: {
    /** The job's containers' names. Defaults to `[FAKE_CONTAINER]`. */
    containers?: string[];
    /** Permissions `testIamPermissions` leaves out of its answer. */
    missingPermissions?: string[];
    /** Whether `jobs.run` names the execution in its metadata (default), or only the operation. */
    namesExecution?: boolean;
  } = {},
): Promise<FakeCloudRun> {
  const containers = options.containers ?? [FAKE_CONTAINER];
  const fake: Omit<FakeCloudRun, "platform"> = {
    runs: [],
    calls: [],
    authorizations: [],
    executions: new Map(),
    tokenRequests: [],
  };
  /** Operations, by name: the execution each created. */
  const operations = new Map<string, string>();
  let sequence = 0;

  /** An execution as `executions.get` renders it. */
  const render = (
    name: string,
    execution: FakeExecution,
    state: FakePlatformState,
  ) => {
    const units = execution.units
      .map((handle) => state.unit(handle))
      .filter((unit): unit is FakeUnit => unit !== undefined);
    const live = units.filter((unit) => unit.state !== "exited");
    const done = live.length === 0;
    return {
      name,
      taskCount: units.length,
      runningCount: units.filter((unit) => unit.state === "running").length,
      succeededCount: done && !execution.cancelled ? units.length : 0,
      failedCount: 0,
      cancelledCount: execution.cancelled ? units.length : 0,
      ...(done ? { completionTime: new Date().toISOString() } : {}),
      conditions: done
        ? [
            {
              type: "Completed",
              state: execution.cancelled
                ? "CONDITION_FAILED"
                : "CONDITION_SUCCEEDED",
              ...(execution.cancelled ? { executionReason: "CANCELLED" } : {}),
            },
          ]
        : [],
    };
  };

  /** The route for every path under `/v2/`. */
  const route = async (
    request: Request,
    state: FakePlatformState,
  ): Promise<Response> => {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    fake.calls.push(`${request.method} ${path}`);
    const authorization = request.headers.get("authorization") ?? "";
    fake.authorizations.push(authorization);
    if (authorization !== `Bearer ${FAKE_GOOGLE_TOKEN}`) {
      return googleError(401, "UNAUTHENTICATED");
    }
    if (request.method === "GET" && path === JOB_PATH) {
      return Response.json({
        name: FAKE_JOB_NAME,
        template: {
          taskCount: 1,
          template: {
            containers: containers.map((name) => ({
              name,
              image: "europe-docker.pkg.dev/jobs-project/jobs/worker:latest",
            })),
            maxRetries: 0,
            timeout: "600s",
          },
        },
      });
    }
    if (request.method === "POST" && path === `${JOB_PATH}:run`) {
      const body = (await request.json()) as {
        overrides?: {
          containerOverrides?: {
            name?: string;
            args?: unknown;
            env?: { name?: string; value?: string }[];
          }[];
          taskCount?: number;
          timeout?: string;
        };
      };
      const override = body.overrides?.containerOverrides?.[0];
      const args = override?.args;
      if (
        !Array.isArray(args) ||
        !args.every((one) => typeof one === "string")
      ) {
        return googleError(400, "INVALID_ARGUMENT");
      }
      if (override?.name !== undefined && !containers.includes(override.name)) {
        return googleError(400, "INVALID_ARGUMENT");
      }
      const env = Object.fromEntries(
        (override?.env ?? []).map((one) => [one.name ?? "", one.value ?? ""]),
      );
      const taskCount = body.overrides?.taskCount ?? 1;
      fake.runs.push({
        ...(override?.name === undefined ? {} : { container: override.name }),
        args: args as string[],
        env,
        ...(body.overrides?.taskCount === undefined
          ? {}
          : { taskCount: body.overrides.taskCount }),
        ...(body.overrides?.timeout === undefined
          ? {}
          : { timeout: body.overrides.timeout }),
      });
      sequence += 1;
      // An execution is named by its first task's unit, so the kit can
      // follow the handle the provider answers.
      const units = Array.from(
        { length: taskCount },
        () => state.start({ argv: args as string[], env }).handle,
      );
      const execution = `${FAKE_JOB_NAME}/executions/${units[0]}`;
      const operation = `projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/operations/op-${String(sequence).padStart(5, "0")}`;
      fake.executions.set(execution, { units, cancelled: false });
      operations.set(operation, execution);
      return Response.json({
        name: operation,
        done: false,
        metadata: {
          "@type": "type.googleapis.com/google.cloud.run.v2.Execution",
          ...(options.namesExecution === false ? {} : { name: execution }),
          job: FAKE_JOB,
        },
      });
    }
    if (
      request.method === "POST" &&
      path === `${JOB_PATH}:testIamPermissions`
    ) {
      const body = (await request.json()) as { permissions?: string[] };
      return Response.json({
        permissions: (body.permissions ?? []).filter(
          (one) => !(options.missingPermissions ?? []).includes(one),
        ),
      });
    }
    const match = UNDER_LOCATION.exec(path);
    if (match !== null) {
      const [, name, cancel] = match as unknown as [string, string, string?];
      if (name.includes("/operations/")) {
        const execution = operations.get(name);
        return execution === undefined || request.method !== "GET"
          ? googleError(404, "NOT_FOUND")
          : Response.json({ name, done: true, response: { name: execution } });
      }
      const execution = fake.executions.get(name);
      if (execution === undefined) return googleError(404, "NOT_FOUND");
      if (request.method === "POST" && cancel === ":cancel") {
        if (
          execution.units.every(
            (handle) => state.unit(handle)?.state === "exited",
          )
        ) {
          return googleError(400, "FAILED_PRECONDITION");
        }
        execution.cancelled = true;
        for (const handle of execution.units) state.stop(handle);
        return Response.json({ name: `${name}-cancel`, done: false });
      }
      if (request.method === "GET" && cancel === undefined) {
        return Response.json(render(name, execution, state));
      }
    }
    return googleError(404, "NOT_FOUND");
  };

  const platform = await fakePlatform(
    {
      "/v2/*": route,
      // Google's token endpoint, for a service-account key whose token_uri
      // points here: any JWT bearer grant answers the fake's token.
      "POST /token": async (request) => {
        const body = await request.text();
        fake.tokenRequests.push(body);
        const form = new URLSearchParams(body);
        return form.get("grant_type") ===
          "urn:ietf:params:oauth:grant-type:jwt-bearer" &&
          (form.get("assertion") ?? "").split(".").length === 3
          ? Response.json({ access_token: FAKE_GOOGLE_TOKEN, expires_in: 3599 })
          : Response.json({ error: "invalid_grant" }, { status: 400 });
      },
    },
    {
      faults: {
        transient: () => googleError(503, "UNAVAILABLE"),
        throttled: (_request, { retryAfterMs }) =>
          googleError(429, "RESOURCE_EXHAUSTED", [
            errorInfo("RATE_LIMIT_EXCEEDED"),
            retryInfo(retryAfterMs),
          ]),
        quota: () =>
          googleError(429, "RESOURCE_EXHAUSTED", [
            errorInfo("RESOURCE_QUOTA_EXCEEDED"),
          ]),
        auth: () => googleError(403, "PERMISSION_DENIED"),
        misconfigured: () => googleError(404, "NOT_FOUND"),
        conflict: () => googleError(409, "ABORTED"),
        "capacity-200": () =>
          Response.json({
            name: `projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/operations/op-failed`,
            done: true,
            error: { code: 8, message: "fake Cloud Run: no capacity" },
          }),
      },
    },
  );
  return Object.assign(fake, { platform });
}
