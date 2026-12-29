import type {
  ProviderCallContext,
  ProviderErrorKind,
  SummonCapabilities,
  UnitStatus,
} from "@bunnery/jobs/provider";
import { defineComputeProvider, ProviderError } from "@bunnery/jobs/provider";
import { z } from "zod";

// What an app passes: checked when the provider is called.
export const Config = z.object({
  url: z.url(),
  pool: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/, "1-40 lowercase letters, digits and dashes"),
  apiToken: z.string().min(8),
});
export type MyComputeConfig = z.input<typeof Config>;
type Valid = z.output<typeof Config>;

// What the platform answers.
const Runs = z.object({
  runs: z.array(z.object({ id: z.string() })),
  failures: z.array(z.object({ reason: z.string() })).optional(),
});
const Refusal = z.object({ error: z.object({ code: z.string() }) });
const Statuses = z.object({
  runs: z.array(
    z.object({
      id: z.string(),
      state: z.string(),
      exitCode: z.number().optional(),
    }),
  ),
});
const STATES: Record<string, UnitStatus["state"]> = {
  QUEUED: "pending",
  RUNNING: "running",
  STOPPED: "exited",
  FAILED: "failed",
};

// The platform's refusals, as the kinds the controller acts on.
function kindOf(status: number, code: string | undefined): ProviderErrorKind {
  if (code === "QuotaExceeded") return "quota";
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "throttled";
  if (status === 400 || status === 404) return "misconfigured";
  return status === 409 ? "conflict" : "transient";
}

async function call(
  config: Valid,
  ctx: ProviderCallContext,
  method: string,
  path: string,
  body?: object,
) {
  let response: Response;
  try {
    response = await ctx.fetch(`${config.url}/v1/pools/${config.pool}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${config.apiToken}`,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctx.signal,
    });
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new ProviderError("my-compute could not be reached", "transient");
  }
  if (!response.ok) {
    const refusal = Refusal.safeParse(await response.json().catch(() => null));
    const code = refusal.success ? refusal.data.error.code : undefined;
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new ProviderError(
      `my-compute answered ${response.status}`,
      kindOf(response.status, code),
      {
        status: response.status,
        ...(code === undefined ? {} : { platformCode: code }),
        ...(Number.isFinite(retryAfter) && retryAfter > 0
          ? { retryAfterMs: retryAfter * 1000 }
          : {}),
      },
    );
  }
  return response;
}

const capabilities: SummonCapabilities = {
  style: "launch",
  dedupe: {
    kind: "token",
    maxLength: 64,
    charset: "A-Za-z0-9-",
    scope: "pool",
    ttlMs: 86_400_000,
    strict: true,
  },
  passes: "argv",
  bootBudgetMs: 60_000,
  shutdown: { signal: "SIGTERM", graceMs: 30_000 },
  maxLifetimeMs: 86_400_000,
  enforcesLifetime: true,
  maxCountPerCall: 10,
};

export const myCompute = defineComputeProvider<Valid, MyComputeConfig>({
  name: "bun-jobs-provider-my-compute",
  version: "0.1.0",
  kind: "my-compute",
  apiVersion: { core: "0.1", summon: "0.2" },
  config: Config,
  secrets: ["apiToken"],
  describe: (config) => ({ pool: config.pool }),
  summon: (config) => ({
    capabilities,
    summon: async (request, ctx) => {
      const response = await call(config, ctx, "POST", "/runs", {
        token: request.dedupeKey,
        count: request.count,
        args: request.argv,
        env: request.env,
        maxRuntimeSeconds: Math.ceil(request.maxLifetimeMs / 1000),
      });
      const answer = Runs.parse(await response.json());
      // A 200 that started nothing: the platform has no room now.
      const failure = answer.failures?.[0];
      if (failure) return { status: "unavailable", reason: failure.reason };
      const handles = answer.runs.map((run) => run.id);
      return response.status === 201
        ? { status: "started", handles }
        : { status: "deduped", handles };
    },
    status: async (handles, ctx) => {
      const ids = handles.map(encodeURIComponent).join(",");
      const { runs } = Statuses.parse(
        await (await call(config, ctx, "GET", `/runs?ids=${ids}`)).json(),
      );
      return handles.map((handle) => {
        const run = runs.find((one) => one.id === handle);
        const state = (run && STATES[run.state]) ?? "unknown";
        return run?.exitCode === undefined
          ? { handle, state }
          : { handle, state, exitCode: run.exitCode };
      });
    },
    cancel: async (handles, ctx) => {
      await call(config, ctx, "POST", "/runs/stop", { ids: handles });
    },
  }),
});
