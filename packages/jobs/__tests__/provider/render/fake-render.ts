import type {
  FakePlatform,
  FakePlatformState,
  FakeUnit,
} from "../../../lib/provider/testing/index";
import { fakePlatform } from "../../../lib/provider/testing/index";

/**
 * A fake of Render's REST API for `renderJob`: retrieve a service, create,
 * retrieve and cancel a one-off job, each failure rendered as Render renders
 * one (`{ id, message, code? }`, with `Retry-After` and the `Ratelimit-*`
 * headers on a 429).
 *
 * Each job's `startCommand` is read back the way a shell reads it, through
 * `sh -c`, so the kit's argument round trip tests the provider's quoting;
 * `shell: false` splits it on spaces instead, as a platform that runs no
 * shell would. Render does not say which it does.
 *
 * It follows Render's API reference, not a live call. Render documents no
 * answer for a spent quota or for no room to start a job: this fake answers
 * the first with a 402 and the second with an error whose code names
 * capacity, which is the provider's reading too.
 */

/** The API key the fake accepts. A test value, not a key. */
export const FAKE_RENDER_KEY = "rnd_fakekeynotarealkey0000000000";

/** The base service it knows. */
export const FAKE_SERVICE = "srv-cph1rs3idesc73a2b2mg";

/** The command every start command must begin with. */
export const FAKE_COMMAND = "bun worker.ts";

/** What one job create was sent. */
export interface FakeCreate {
  /** The start command, as sent. */
  startCommand: string;
  /** The plan, when one was sent. */
  planId?: string;
}

/** One job the fake holds. */
interface FakeJob {
  /** Its unit. */
  unit: string;
  /** Whether it was cancelled. */
  canceled: boolean;
}

/** What the fake saw, and how a test steers it. */
export interface FakeRender {
  /** The fake, for the kit. */
  platform: FakePlatform;
  /** The base URL a provider's `endpoint` names: the fake's origin and `/v1`. */
  endpoint: string;
  /** Every job create body, in order. */
  creates: FakeCreate[];
  /** Every call, as `METHOD /path`, in order. */
  calls: string[];
  /** Every `Authorization` header sent, in order. */
  authorizations: string[];
  /** The arguments each start command's words after {@link FAKE_COMMAND} came to, in order. */
  argvs: string[][];
}

/** A Render error answer. */
function renderError(
  status: number,
  message: string,
  extra: { code?: string; headers?: Record<string, string> } = {},
): Response {
  return Response.json(
    {
      id: "00000000-0000-4000-8000-000000000000",
      message,
      ...(extra.code === undefined ? {} : { code: extra.code }),
    },
    { status, headers: extra.headers ?? {} },
  );
}

/** A job's path under the service, with an optional `/cancel`. */
const JOB = new RegExp(
  `^/v1/services/${FAKE_SERVICE}/jobs/([\\w-]+)(/cancel)?$`,
);

/** The words of a command line, read by `sh` as a shell would. */
async function shellWords(line: string): Promise<string[] | undefined> {
  const child = Bun.spawn(["sh", "-c", `set -- ${line}\nprintf '%s\\0' "$@"`], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const [code, out] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  if (code !== 0) return undefined;
  return out === "" ? [] : out.slice(0, -1).split("\0");
}

/** Starts the fake on a free port. Close it after the test. */
export async function renderFake(
  options: {
    /** Whether a start command is read by a shell (`true`, the default) or split on spaces. */
    shell?: boolean;
    /** The service's type. Defaults to `"background_worker"`. */
    type?: string;
    /** Whether the service is suspended. */
    suspended?: boolean;
    /**
     * Whether the key must be {@link FAKE_RENDER_KEY} (the default), or any
     * bearer token: the kit replaces a declared secret with its own canary.
     */
    verify?: "key" | "shape";
  } = {},
): Promise<FakeRender> {
  const fake: Omit<FakeRender, "platform" | "endpoint"> = {
    creates: [],
    calls: [],
    authorizations: [],
    argvs: [],
  };
  const jobs = new Map<string, FakeJob>();

  /** The service as Render renders it. */
  const service = () =>
    Response.json({
      id: FAKE_SERVICE,
      name: "jobs-worker",
      type: options.type ?? "background_worker",
      suspended: options.suspended === true ? "suspended" : "not_suspended",
      suspenders: options.suspended === true ? ["user"] : [],
      serviceDetails: { runtime: "node", plan: "starter", region: "frankfurt" },
    });

  /** A job as Render renders it. */
  const render = (id: string, job: FakeJob, state: FakePlatformState) => {
    const unit: FakeUnit | undefined = state.unit(job.unit);
    const status = job.canceled
      ? "canceled"
      : unit === undefined || unit.state === "exited"
        ? "succeeded"
        : unit.state === "running"
          ? "running"
          : "pending";
    return {
      id,
      serviceId: FAKE_SERVICE,
      startCommand: FAKE_COMMAND,
      planId: "plan-srv-004",
      status,
      createdAt: "2026-12-26T00:00:00.000Z",
    };
  };

  /** The route for every path under `/v1/`. */
  const route = async (
    request: Request,
    state: FakePlatformState,
  ): Promise<Response> => {
    const path = decodeURIComponent(new URL(request.url).pathname);
    fake.calls.push(`${request.method} ${path}`);
    const authorization = request.headers.get("authorization") ?? "";
    fake.authorizations.push(authorization);
    if (
      options.verify === "shape"
        ? !/^Bearer \S+$/.test(authorization)
        : authorization !== `Bearer ${FAKE_RENDER_KEY}`
    ) {
      return renderError(401, "unauthorized");
    }
    if (request.method === "GET" && path === `/v1/services/${FAKE_SERVICE}`) {
      return service();
    }
    if (
      request.method === "POST" &&
      path === `/v1/services/${FAKE_SERVICE}/jobs`
    ) {
      const body = (await request.json()) as Partial<FakeCreate>;
      if (typeof body.startCommand !== "string") {
        return renderError(400, "startCommand is required");
      }
      fake.creates.push({
        startCommand: body.startCommand,
        ...(body.planId === undefined ? {} : { planId: body.planId }),
      });
      if (!body.startCommand.startsWith(`${FAKE_COMMAND} `)) {
        return renderError(400, "the fake runs only its own command");
      }
      const rest = body.startCommand.slice(FAKE_COMMAND.length + 1);
      const argv =
        options.shell === false
          ? rest.split(" ").filter((word) => word !== "")
          : await shellWords(rest);
      if (argv === undefined) {
        return renderError(400, "the start command does not parse");
      }
      fake.argvs.push(argv);
      // A job is named by its unit, so the kit can follow the handle the
      // provider answers. Render's own ids are `job-` and 20 characters.
      const unit = state.start({ argv }).handle;
      const id = unit;
      const job = { unit, canceled: false };
      jobs.set(id, job);
      return Response.json(render(id, job, state), { status: 201 });
    }
    const match = JOB.exec(path);
    if (match !== null) {
      const [, id, cancel] = match as unknown as [string, string, string?];
      const job = jobs.get(id);
      if (job === undefined) return renderError(404, "not found");
      if (request.method === "POST" && cancel === "/cancel") {
        job.canceled = true;
        state.stop(job.unit);
        return Response.json(render(id, job, state));
      }
      if (request.method === "GET" && cancel === undefined) {
        return Response.json(render(id, job, state));
      }
    }
    return renderError(404, "not found");
  };

  const platform = await fakePlatform(
    { "/v1/*": route },
    {
      limits: { maxDurationMs: 30 * 24 * 60 * 60 * 1_000 },
      faults: {
        transient: () => renderError(503, "service unavailable"),
        throttled: (_request, { retryAfterMs }) =>
          renderError(429, "rate limit exceeded", {
            headers: {
              "retry-after": String(Math.ceil(retryAfterMs / 1_000)),
              "ratelimit-limit": "100",
              "ratelimit-remaining": "0",
              "ratelimit-reset": String(Math.ceil(retryAfterMs / 1_000)),
            },
          }),
        quota: () => renderError(402, "payment required"),
        auth: () =>
          renderError(403, "forbidden", { code: "insufficient_token_scope" }),
        misconfigured: () => renderError(404, "not found"),
        conflict: () => renderError(409, "conflict"),
        // The service reads as usual; a job is refused for room.
        "capacity-200": (request) =>
          request.method === "GET"
            ? service()
            : renderError(503, "no capacity", {
                code: "insufficient_capacity",
              }),
      },
    },
  );
  return Object.assign(fake, { platform, endpoint: `${platform.url}/v1` });
}
