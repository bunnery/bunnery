import type {
  FakePlatform,
  FakePlatformState,
} from "../../../lib/provider/testing/index";
import { fakePlatform } from "../../../lib/provider/testing/index";
import { FAKE_GOOGLE_TOKEN, FAKE_PROJECT, FAKE_REGION } from "./fake-cloud-run";

/**
 * A fake of the Cloud Run Admin API v2's worker pools, for
 * `cloudRunWorkerPool`: `workerPools.get`, `workerPools.patch` (the manual
 * instance count only) and `workerPools.testIamPermissions`, each failure
 * rendered as Google renders one.
 *
 * It follows Google's documentation, not a live call: the pool carries an
 * `etag` that changes on every change, and a `PATCH` whose `etag` is stale
 * is refused `409 ABORTED` (AIP-154). A rise of the count starts units with
 * the pool's deployed `args`; a fall stops the newest. `restart()` replaces
 * a running instance with one on the same arguments, as a pool does after a
 * crash. The count is always the platform's live units.
 */

/** The worker pool's name. */
export const FAKE_POOL = "jobs-pool";

/** The worker container of {@link FAKE_POOL}. */
export const FAKE_POOL_CONTAINER = "worker";

/** The pool's resource name. */
export const FAKE_POOL_NAME = `projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/workerPools/${FAKE_POOL}`;

/** One container of the fake pool's template. */
export interface FakePoolContainer {
  /** Its name. */
  name: string;
  /** Its `args`. */
  args: string[];
}

/** What the fake saw, and how a test steers it. */
export interface FakeCloudRunPool {
  /** The fake, for the kit. */
  platform: FakePlatform;
  /** Every call, as `METHOD /path?query`, in order. */
  calls: string[];
  /** Every `PATCH` body, in order. */
  patches: Record<string, unknown>[];
  /** The pool's template containers: change them to redeploy it. */
  containers: FakePoolContainer[];
  /** The pool's manual instance count now. */
  readonly count: number;
  /** The pool's etag now. */
  readonly etag: string;
  /** Changes the pool behind the provider's back (a hand edit): the count, and a new etag. */
  edit: (count: number) => void;
  /** Replaces the oldest running instance with a new one on the same arguments. Answers its handle. */
  restart: () => string | undefined;
}

/** A Google error answer, with typed details where Google documents them. */
function googleError(
  status: number,
  code: string,
  details: unknown[] = [],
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
    { status },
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

/** The pool's path under `/v2/`. */
const POOL_PATH = `/v2/${FAKE_POOL_NAME}`;

/** Starts the fake on a free port. Close it after the test. */
export async function cloudRunPoolFake(options: {
  /** The pool's template containers. */
  containers: FakePoolContainer[];
  /** Its count at the start. Defaults to `0`. */
  count?: number;
  /** Permissions `testIamPermissions` leaves out of its answer. */
  missingPermissions?: string[];
  /** The most units the platform runs, for the kit's at-capacity checks. */
  maxUnits?: number;
}): Promise<FakeCloudRunPool> {
  let count = options.count ?? 0;
  let revision = 1;
  let state: FakePlatformState | undefined;
  const calls: string[] = [];
  const patches: Record<string, unknown>[] = [];
  const containers = options.containers;
  const etag = (): string => `W/"fake-${revision}"`;
  /** Whether the next PATCH answers an operation already failed for capacity. */
  let failNextPatch = false;
  /** An operation that already failed, out of capacity: nothing changed. */
  const failedOperation = (): Response =>
    Response.json({
      name: `projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/operations/op-failed`,
      done: true,
      error: { code: 8, message: "fake Cloud Run: no capacity" },
    });

  /** The args units start with: the container carrying the lookup flag, else the first. */
  const deployed = (): string[] =>
    (
      containers.find((one) =>
        one.args.some((arg) => arg.startsWith("--bun-jobs-summon-lookup")),
      ) ?? containers[0]
    )?.args ?? [];

  /** Brings the units to `count`, starting new ones on the deployed args. */
  const settle = (platform: FakePlatformState): void => {
    platform.scale(count, { argv: deployed() });
  };

  const route = async (
    request: Request,
    platform: FakePlatformState,
  ): Promise<Response> => {
    if (state === undefined) {
      // The first call: the pool's starting instances come up.
      state = platform;
      settle(platform);
    }
    // The count is the platform's: a unit stopped or started outside a
    // PATCH (the kit filling the pool to its ceiling) moves it.
    count = platform.count;
    // The fault reaches only the PATCH that follows its read.
    if (request.method !== "PATCH") failNextPatch = false;
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    calls.push(`${request.method} ${path}${url.search}`);
    if (
      request.headers.get("authorization") !== `Bearer ${FAKE_GOOGLE_TOKEN}`
    ) {
      return googleError(401, "UNAUTHENTICATED");
    }
    if (request.method === "GET" && path === POOL_PATH) {
      return Response.json({
        name: FAKE_POOL_NAME,
        etag: etag(),
        scaling: count === 0 ? {} : { manualInstanceCount: count },
        template: {
          containers: containers.map((one) => ({
            name: one.name,
            image: "europe-docker.pkg.dev/jobs-project/jobs/worker:latest",
            args: one.args,
          })),
        },
        reconciling: false,
      });
    }
    if (request.method === "PATCH" && path === POOL_PATH) {
      const body = (await request.json()) as Record<string, unknown>;
      patches.push(body);
      if (failNextPatch) {
        failNextPatch = false;
        return failedOperation();
      }
      if (
        url.searchParams.get("updateMask") !== "scaling.manualInstanceCount"
      ) {
        return googleError(400, "INVALID_ARGUMENT");
      }
      if (body.etag !== undefined && body.etag !== etag()) {
        return googleError(409, "ABORTED");
      }
      const next = (
        body.scaling as { manualInstanceCount?: unknown } | undefined
      )?.manualInstanceCount;
      if (typeof next !== "number" || !Number.isSafeInteger(next) || next < 0) {
        return googleError(400, "INVALID_ARGUMENT");
      }
      count = next;
      revision += 1;
      settle(platform);
      return Response.json({
        name: `projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/operations/op-${revision}`,
        done: false,
      });
    }
    if (
      request.method === "POST" &&
      path === `${POOL_PATH}:testIamPermissions`
    ) {
      const body = (await request.json()) as { permissions?: string[] };
      return Response.json({
        permissions: (body.permissions ?? []).filter(
          (one) => !(options.missingPermissions ?? []).includes(one),
        ),
      });
    }
    return googleError(404, "NOT_FOUND");
  };

  const platform = await fakePlatform(
    { "/v2/*": route },
    {
      ...(options.maxUnits === undefined
        ? {}
        : { limits: { maxUnits: options.maxUnits } }),
      // A deploy replaces the worker container's arguments, as a user's
      // redeploy with summonStaticArgs()'s arguments does.
      deploy: (argv) => {
        const worker =
          containers.find((one) =>
            one.args.some((arg) => arg.startsWith("--bun-jobs-summon-lookup")),
          ) ?? containers[0];
        if (worker !== undefined) worker.args = [...argv];
      },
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
        // This fake's reading of a change the platform could not make: the
        // PATCH's operation answers already failed, out of capacity. A read
        // that meets the fault is answered and passes it to the next PATCH.
        "capacity-200": async (request) => {
          if (request.method === "GET" && state !== undefined) {
            const answer = await route(request, state);
            failNextPatch = true;
            return answer;
          }
          return failedOperation();
        },
      },
    },
  );
  return {
    platform,
    calls,
    patches,
    containers,
    get count() {
      return count;
    },
    get etag() {
      return etag();
    },
    edit: (next) => {
      count = next;
      revision += 1;
      if (state !== undefined) settle(state);
    },
    restart: () => {
      if (state === undefined) return undefined;
      const oldest = state.units.find((unit) => unit.state !== "exited");
      if (oldest === undefined) return undefined;
      state.stop(oldest.handle);
      return state.start({ argv: oldest.argv }).handle;
    },
  };
}
