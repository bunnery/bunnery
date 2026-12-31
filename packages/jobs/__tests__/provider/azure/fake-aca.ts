import type {
  FakePlatform,
  FakePlatformState,
  FakeUnit,
} from "../../../lib/provider/testing/index";
import { fakePlatform } from "../../../lib/provider/testing/index";

/**
 * A fake of Azure Resource Manager's Container Apps jobs API, for `acaJob`:
 * `jobs.get`, `jobs.start`, `executions.get` and `executions.stop`, each
 * failure rendered as ARM renders one (`{ "error": { code, message } }`,
 * with `Retry-After` on a throttle). {@link entraFake} is Entra ID's token
 * endpoint, a server of its own, as Entra ID is another host.
 *
 * It follows Microsoft's documentation, not a live call. Azure documents no
 * answer for an environment with no room to start a replica: this fake
 * refuses the start with a code naming capacity, which is the provider's
 * reading too.
 */

/** The bearer token the fake accepts. A test value, not a token. */
export const FAKE_AZURE_TOKEN = "fake-azure-token-not-a-real-token";

/** The subscription it knows. */
export const FAKE_SUBSCRIPTION = "00000000-0000-4000-8000-000000000000";

/** The resource group the job is in. */
export const FAKE_RESOURCE_GROUP = "jobs";

/** The job's name. */
export const FAKE_JOB = "jobs-worker";

/** The worker container of {@link FAKE_JOB}. */
export const FAKE_CONTAINER = "worker";

/** The tenant whose token endpoint the fake serves. */
export const FAKE_TENANT = "11111111-1111-4111-8111-111111111111";

/** The job's path. */
export const FAKE_JOB_PATH = `/subscriptions/${FAKE_SUBSCRIPTION}/resourceGroups/${FAKE_RESOURCE_GROUP}/providers/Microsoft.App/jobs/${FAKE_JOB}`;

/** One container of a start's template, as the fake read it. */
export interface FakeTemplateContainer {
  /** The container's name. */
  name?: string;
  /** Its image. */
  image?: string;
  /** Its arguments. */
  args?: string[];
  /** Its environment, as sent. */
  env?: { name: string; value?: string; secretRef?: string }[];
  /** Its CPU and memory. */
  resources?: unknown;
}

/** What one `jobs.start` was sent. */
export interface FakeStart {
  /** The template's containers. */
  containers: FakeTemplateContainer[];
  /** The template's init containers, if any. */
  initContainers?: FakeTemplateContainer[];
}

/** One execution the fake holds. */
interface FakeExecution {
  /** Its unit. */
  unit: string;
  /** Whether it was stopped. */
  stopped: boolean;
}

/** What the fake saw, and how a test steers it. */
export interface FakeAca {
  /** The fake, for the kit. */
  platform: FakePlatform;
  /** Every `jobs.start` body, in order. */
  starts: FakeStart[];
  /** Every call, as `METHOD /path`, in order (the query left out). */
  calls: string[];
  /** Every `api-version` sent, in order. */
  apiVersions: string[];
  /** Every `Authorization` header sent, in order. */
  authorizations: string[];
  /** The executions, by name. */
  executions: Map<string, FakeExecution>;
}

/** An ARM error answer. */
function armError(
  status: number,
  code: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { error: { code, message: `fake Container Apps: ${code}` } },
    { status, headers },
  );
}

/** An execution's path under the job, with an optional `/stop`. */
const EXECUTION = new RegExp(
  `^${FAKE_JOB_PATH.replaceAll(".", "\\.")}/executions/([a-z0-9-]+)(/stop)?$`,
);

/** A start's operation, while it is being accepted. */
const OPERATION = new RegExp(
  `^/subscriptions/${FAKE_SUBSCRIPTION}/providers/Microsoft\\.App/locations/westeurope/containerappsjobOperationResults/(op-\\d+)$`,
);

/** Starts the fake on a free port. Close it after the test. */
export async function acaFake(
  options: {
    /** The job's containers: names, with the worker's own args and env. Defaults to one {@link FAKE_CONTAINER}. */
    containers?: FakeTemplateContainer[];
    /** The job's init containers. */
    initContainers?: FakeTemplateContainer[];
    /** The job's trigger type. Defaults to `"Manual"`. */
    triggerType?: string;
    /** Whether a start answers 202 with a `Location` to follow, rather than 200 with the execution. */
    accepted?: boolean;
    /** The `Location` a 202 names, overriding the fake's own. */
    location?: string;
  } = {},
): Promise<FakeAca> {
  const containers = options.containers ?? [
    {
      name: FAKE_CONTAINER,
      image: "jobsacr.azurecr.io/worker:latest",
      args: ["--from-the-job"],
      env: [
        { name: "DATABASE_URL", secretRef: "database-url" },
        { name: "APP_ENV", value: "staging" },
      ],
      resources: { cpu: 0.5, memory: "1Gi" },
    },
  ];
  const fake: Omit<FakeAca, "platform"> = {
    starts: [],
    calls: [],
    apiVersions: [],
    authorizations: [],
    executions: new Map(),
  };
  /** Operations, by id: the execution each created. */
  const operations = new Map<string, string>();
  let sequence = 0;

  /** The job as `jobs.get` renders it. */
  const job = () =>
    Response.json({
      id: FAKE_JOB_PATH,
      name: FAKE_JOB,
      type: "Microsoft.App/jobs",
      location: "West Europe",
      properties: {
        provisioningState: "Succeeded",
        configuration: {
          triggerType: options.triggerType ?? "Manual",
          replicaTimeout: 1_800,
          replicaRetryLimit: 0,
          manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 },
          secrets: [{ name: "database-url" }],
        },
        template: {
          containers,
          ...(options.initContainers === undefined
            ? {}
            : { initContainers: options.initContainers }),
        },
      },
    });

  /** An execution as `executions.get` renders it. */
  const render = (
    name: string,
    execution: FakeExecution,
    state: FakePlatformState,
  ) => {
    const unit: FakeUnit | undefined = state.unit(execution.unit);
    const status = execution.stopped
      ? "Stopped"
      : unit === undefined || unit.state === "exited"
        ? "Succeeded"
        : unit.state === "running"
          ? "Running"
          : "Processing";
    return {
      id: `${FAKE_JOB_PATH}/executions/${name}`,
      name,
      properties: { status },
    };
  };

  /** The route for every path under `/subscriptions/`. */
  const route = async (
    request: Request,
    state: FakePlatformState,
  ): Promise<Response> => {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    fake.calls.push(`${request.method} ${path}`);
    fake.apiVersions.push(url.searchParams.get("api-version") ?? "");
    const authorization = request.headers.get("authorization") ?? "";
    fake.authorizations.push(authorization);
    if (authorization !== `Bearer ${FAKE_AZURE_TOKEN}`) {
      return armError(401, "InvalidAuthenticationToken");
    }
    if (request.method === "GET" && path === FAKE_JOB_PATH) return job();
    if (request.method === "POST" && path === `${FAKE_JOB_PATH}/start`) {
      const body = (await request.json()) as Partial<FakeStart>;
      if (!Array.isArray(body.containers) || body.containers.length === 0) {
        return armError(400, "InvalidRequestContent");
      }
      const worker = body.containers.find((one) => one.name === FAKE_CONTAINER);
      const args = worker?.args ?? [];
      if (!args.every((one) => typeof one === "string")) {
        return armError(400, "InvalidRequestContent");
      }
      fake.starts.push({
        containers: body.containers,
        ...(body.initContainers === undefined
          ? {}
          : { initContainers: body.initContainers }),
      });
      const env = Object.fromEntries(
        (worker?.env ?? [])
          .filter((one) => one.value !== undefined)
          .map((one) => [one.name, one.value ?? ""]),
      );
      // An execution is named by its unit, so the kit can follow the
      // handle the provider answers.
      const unit = state.start({ argv: args, env }).handle;
      fake.executions.set(unit, { unit, stopped: false });
      if (options.accepted === true) {
        sequence += 1;
        const id = `op-${String(sequence).padStart(5, "0")}`;
        operations.set(id, unit);
        return new Response(null, {
          status: 202,
          headers: {
            location:
              options.location ??
              `${url.origin}/subscriptions/${FAKE_SUBSCRIPTION}/providers/Microsoft.App/locations/westeurope/containerappsjobOperationResults/${id}?api-version=2026-07-01`,
          },
        });
      }
      return Response.json({
        id: `${FAKE_JOB_PATH}/executions/${unit}`,
        name: unit,
      });
    }
    const operation = OPERATION.exec(path);
    if (operation !== null && request.method === "GET") {
      const execution = operations.get(operation[1] ?? "");
      return execution === undefined
        ? armError(404, "NotFound")
        : Response.json({
            id: `${FAKE_JOB_PATH}/executions/${execution}`,
            name: execution,
          });
    }
    const match = EXECUTION.exec(path);
    if (match !== null) {
      const [, name, stop] = match as unknown as [string, string, string?];
      const execution = fake.executions.get(name);
      if (execution === undefined) return armError(404, "ResourceNotFound");
      if (request.method === "POST" && stop === "/stop") {
        execution.stopped = true;
        state.stop(execution.unit);
        return Response.json({
          id: `${FAKE_JOB_PATH}/executions/${name}`,
          name,
        });
      }
      if (request.method === "GET" && stop === undefined) {
        return Response.json(render(name, execution, state));
      }
    }
    return armError(404, "ResourceNotFound");
  };

  const platform = await fakePlatform(
    { "/subscriptions/*": route },
    {
      faults: {
        transient: () => armError(503, "ServiceUnavailable"),
        throttled: (_request, { retryAfterMs }) =>
          armError(429, "TooManyRequests", {
            "retry-after": String(Math.ceil(retryAfterMs / 1_000)),
          }),
        quota: () => armError(409, "QuotaExceeded"),
        auth: () => armError(403, "AuthorizationFailed"),
        misconfigured: () => armError(404, "ResourceNotFound"),
        conflict: () => armError(409, "Conflict"),
        // The job reads as usual; its start is refused for room.
        "capacity-200": (request) =>
          request.method === "GET"
            ? job()
            : armError(409, "ManagedEnvironmentInsufficientCapacity"),
      },
    },
  );
  return Object.assign(fake, { platform });
}

/** Entra ID's token endpoint for a client secret, apart from the platform. */
export interface FakeEntra {
  /** Its origin, for `AZURE_AUTHORITY_HOST`. */
  url: string;
  /** Every body it received, in order. */
  tokenRequests: string[];
  /** Stops it. */
  close: () => Promise<void>;
}

/** Starts Entra ID's fake token endpoint on a free port: a client-credentials grant for {@link FAKE_TENANT} answers {@link FAKE_AZURE_TOKEN}. */
export function entraFake(): FakeEntra {
  const tokenRequests: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    routes: {
      [`/${FAKE_TENANT}/oauth2/v2.0/token`]: {
        POST: async (request) => {
          const body = await request.text();
          tokenRequests.push(body);
          const form = new URLSearchParams(body);
          return form.get("grant_type") === "client_credentials" &&
            (form.get("client_secret") ?? "") !== ""
            ? Response.json({
                token_type: "Bearer",
                access_token: FAKE_AZURE_TOKEN,
                expires_in: 3599,
              })
            : Response.json({ error: "invalid_client" }, { status: 401 });
        },
      },
    },
    fetch: () => new Response(null, { status: 404 }),
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    tokenRequests,
    close: async () => {
      await server.stop(true);
    },
  };
}
