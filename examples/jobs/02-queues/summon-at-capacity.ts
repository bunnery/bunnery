/**
 * A provider at its own ceiling: the `at-capacity` answer, what a controller
 * does with it, and the two conformance checks that need a fake's
 * `limits.maxUnits`.
 *
 * ```bash
 * bun 02-queues/summon-at-capacity.ts
 * ```
 *
 * ```ts
 * // In a provider's summon facet, for a platform that says it is full:
 * if (full) {
 *   return setup.api.summon === "0.2"
 *     ? throwThrottled()                       // a controller of 0.2 knows no at-capacity
 *     : { status: "at-capacity", reason: "AccountUnitLimit", retryAfterMs: 120_000 };
 * }
 * ```
 *
 * The summoner and the platform here are made up and start nothing that
 * runs. Summoning needs a backend another process can reach, so on the
 * memory driver this runs on a temporary SQLite file.
 *
 * The points that are easy to get wrong:
 *
 * - **`at-capacity` costs nothing.** The attempt is dropped, the hourly and
 *   daily budget gets its attempt back, the failure count, backoff and
 *   circuit are left alone, and `onSummonFailed` is not told: the platform
 *   is full, nothing is broken.
 * - **It holds the next attempts back until `capacityUntil`**: the
 *   provider's `retryAfterMs`, else the policy's `cooldown`. A check before
 *   then is skipped with the reason `"at-capacity"` and calls nothing; a
 *   forced check (`check({ force: true })`) still tries, for an operator who
 *   has just raised the limit. `reset()` clears it, and so does an attempt
 *   the provider answers `started`: the platform has just shown there is
 *   room.
 * - **It is a summon 0.3 answer.** A provider reads the setup context's
 *   `api.summon`, and below `0.3` throws a `throttled` `ProviderError` for the
 *   ceiling instead. The kit's `summon.capacity.version-gate` configures the
 *   provider at `0.2` to check that, and `summon.capacity.no-cost` runs a real
 *   controller at the ceiling. Both run only when the fake declares
 *   `limits.maxUnits` and answers a start beyond it as the platform does.
 * - **A fake's ceiling is a test value, above what the kit's other groups
 *   start.** They leave their units live, and the concurrency group makes 16
 *   calls at once: over a fake whose ceiling is 3 it fails, the calls having
 *   met the ceiling.
 */
import type { SummonCheckResult, SummonRequest } from "@bunnery/jobs";
import type { SummonCapabilities, SummonResult } from "@bunnery/jobs/provider";
import type { ConformanceReport } from "@bunnery/jobs/provider/testing";
import { noopLogger } from "@bunnery/common";
import { BunJobs, defineSummoner } from "@bunnery/jobs";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "@bunnery/jobs/provider";
import {
  fakePlatform,
  runProviderConformance,
} from "@bunnery/jobs/provider/testing";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("A provider at its own ceiling: at-capacity");

const config = crossProcessDriver();
const namespace = exampleNamespace("summon-at-capacity");

/** How long the platform asks to be left alone once full, in ms. */
const RETRY_AFTER_MS = 120_000;

/** A check's outcome, or `skipped <reason>`. */
const said = (result: SummonCheckResult): string =>
  result.action === "summoned"
    ? result.outcome
    : result.action === "skipped"
      ? `skipped ${result.reason}`
      : result.action;

/* ------------------------------------------------------------------ */
step("1. A summoner that answers at-capacity");

/** Every request the full platform was sent. */
const calls: SummonRequest[] = [];
/** What the hook was told. */
const told: string[] = [];

/** Whether the account has room: an operator raises its limit in step 3b. */
let room = false;

const full = defineSummoner({
  kind: "example-full-account",
  invoke: async (request: SummonRequest): Promise<SummonResult> => {
    calls.push(request);
    return room
      ? { status: "started", handles: [`unit-${calls.length}`] }
      : {
          status: "at-capacity",
          reason: "AccountUnitLimit",
          retryAfterMs: RETRY_AFTER_MS,
        };
  },
});

const jobs = new BunJobs({
  namespace,
  driver: config,
  logger: noopLogger,
  summon: {
    renders: {
      summoner: full,
      triggers: { onAdd: false, events: false, poll: false },
      cooldown: 0,
      backoff: { initial: 1, max: 1 },
      circuit: { failures: 1, resetAfter: 600_000 },
      budget: { perHour: 5, perDay: 20 },
      onSummonFailed: (failure) => {
        told.push(failure.outcome);
      },
    },
  },
});
const controller = jobs.summonController("renders");
await jobs.queue("renders").add("render", { page: 1 });

const before = Date.now();
const first = await controller.check();
const status = await controller.status();
await new Promise<void>((resolve) => setImmediate(resolve));
show("the check, and the status after it", {
  outcome: said(first),
  detail: status.last?.detail,
  failures: status.failures,
  budget: { hour: status.budget?.hour, day: status.budget?.day },
  backoffUntil: status.backoffUntil,
  circuitOpenUntil: status.circuitOpenUntil,
  capacityUntilIn: (status.capacityUntil ?? 0) - before,
});
checkEqual(
  "the check's outcome is at-capacity, with the provider's reason as its detail",
  [said(first), status.last?.detail],
  ["at-capacity", "AccountUnitLimit"],
);
checkEqual(
  "it cost nothing: no failure counted, the budget's attempt given back, no backoff, the circuit closed, the hook not told",
  [
    status.failures,
    status.budget?.hour,
    status.budget?.day,
    status.backoffUntil,
    status.circuitOpenUntil,
    told,
  ],
  [0, 0, 0, undefined, undefined, []],
);
check(
  "capacityUntil is the provider's retryAfterMs ahead",
  status.capacityUntil !== undefined &&
    status.capacityUntil >= before + RETRY_AFTER_MS &&
    status.capacityUntil <= Date.now() + RETRY_AFTER_MS,
);

/* ------------------------------------------------------------------ */
step("2. Until then, a check is skipped; a forced one still tries");

const held = await controller.check();
checkEqual(
  "the next check is skipped as at-capacity, and calls nothing",
  [said(held), calls.length],
  ["skipped at-capacity", 1],
);
const forced = await controller.check({ force: true });
checkEqual(
  "a forced check calls the provider again: an operator may have raised the limit",
  [said(forced), calls.length],
  ["at-capacity", 2],
);

/* ------------------------------------------------------------------ */
step("3. reset() clears the wait");

await controller.reset();
checkEqual(
  "after reset(), capacityUntil is gone and the next check calls the provider",
  [
    (await controller.status()).capacityUntil,
    said(await controller.check()),
    calls.length,
  ],
  [undefined, "at-capacity", 3],
);

/* ------------------------------------------------------------------ */
step("3b. A started attempt clears it too");

room = true;
checkEqual(
  "once the limit is raised, a forced check starts one and capacityUntil is gone",
  [
    said(await controller.check({ force: true })),
    (await controller.status()).capacityUntil,
  ],
  ["started", undefined],
);
await jobs.purge();
await jobs.close();

/* ------------------------------------------------------------------ */
step("4. A provider reads the negotiated summon version");

/**
 * The fake's ceiling. The kit's other groups start units too and leave them
 * live (its concurrency group makes 16 calls at once), so a fake's ceiling
 * sits above what they start: a test value, not the platform's real limit.
 */
const MAX_UNITS = 40;

/**
 * The made-up platform: `POST /v1/units` starts one unit, or answers a 409
 * `AccountUnitLimit` with a `Retry-After` once `maxUnits` are live; it
 * declares that ceiling as `limits.maxUnits`.
 */
async function platform(maxUnits = MAX_UNITS) {
  return await fakePlatform(
    {
      "POST /v1/units": async (request, state) => {
        const body = (await request.json()) as { args: string[] };
        if (state.count >= maxUnits) {
          return Response.json(
            { error: { code: "AccountUnitLimit" } },
            { status: 409, headers: { "retry-after": "120" } },
          );
        }
        return Response.json(
          { handle: state.start({ argv: body.args }).handle },
          { status: 201 },
        );
      },
      "GET /v1/units": (request, state) =>
        Response.json(
          (new URL(request.url).searchParams.get("handles") ?? "")
            .split(",")
            .filter((handle) => handle !== "")
            .map((handle) => ({
              handle,
              state: state.unit(handle)?.state ?? "unknown",
            })),
        ),
      "POST /v1/units/cancel": async (request, state) => {
        for (const handle of ((await request.json()) as { handles: string[] })
          .handles) {
          state.stop(handle);
        }
        return new Response(null, { status: 204 });
      },
    },
    { limits: { maxUnits } },
  );
}

/** Any other refusal, as the `ProviderError` kind its status means. */
function failure(response: Response): ProviderError {
  const kind =
    response.status === 429
      ? "throttled"
      : response.status === 403
        ? "quota"
        : response.status === 401
          ? "auth"
          : response.status === 404
            ? "misconfigured"
            : response.status === 409
              ? "conflict"
              : "transient";
  return new ProviderError(`the platform answered ${response.status}`, kind, {
    status: response.status,
    ...(kind === "throttled" || kind === "quota"
      ? {
          retryAfterMs:
            Number(response.headers.get("retry-after") ?? 1) * 1_000,
        }
      : {}),
  });
}

/** The provider: `full` decides what it answers at the ceiling. */
function provider(full: "gated" | "always") {
  return defineComputeProvider<{ url: string }>({
    name: "bun-jobs-provider-example-ceiling",
    version: "1.0.0",
    kind: "example-ceiling",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      summon: COMPUTE_PROVIDER_API.summon,
    },
    summon: (resolved, setup) => {
      // Read once, when the provider is configured: the version the host
      // negotiated, never the host's package version.
      const answersAtCapacity = full === "always" || setup.api.summon !== "0.2";
      const capabilities: SummonCapabilities = {
        style: "launch",
        dedupe: { kind: "none" },
        passes: "argv",
        bootBudgetMs: 60_000,
        shutdown: { signal: "SIGTERM", graceMs: 1_000 },
        maxLifetimeMs: null,
        enforcesLifetime: false,
      };
      return {
        capabilities,
        summon: async (request, ctx) => {
          const response = await ctx.fetch(`${resolved.url}/v1/units`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ args: request.argv }),
            signal: ctx.signal,
          });
          const code =
            response.status === 409
              ? (
                  (await response
                    .clone()
                    .json()
                    .catch(() => ({}))) as { error?: { code?: string } }
                ).error?.code
              : undefined;
          if (code === "AccountUnitLimit") {
            const retryAfterMs =
              Number(response.headers.get("retry-after") ?? 60) * 1_000;
            if (answersAtCapacity) {
              return {
                status: "at-capacity",
                reason: "AccountUnitLimit",
                retryAfterMs,
              };
            }
            throw new ProviderError("the account is full", "throttled", {
              platformCode: "AccountUnitLimit",
              retryAfterMs,
            });
          }
          if (!response.ok) {
            throw failure(response);
          }
          const answer = (await response.json()) as {
            handle?: string;
            failures?: { reason: string }[];
          };
          // A 200 with no capacity is an answer, not an error.
          if (answer.failures !== undefined && answer.failures.length > 0) {
            return { status: "unavailable", reason: answer.failures[0].reason };
          }
          return { status: "started", handles: [answer.handle ?? ""] };
        },
        status: async (handles, ctx) => {
          const response = await ctx.fetch(
            `${resolved.url}/v1/units?handles=${handles.map(encodeURIComponent).join(",")}`,
            { signal: ctx.signal },
          );
          return (await response.json()) as {
            handle: string;
            state: "pending" | "running" | "exited" | "unknown";
          }[];
        },
        cancel: async (handles, ctx) => {
          await ctx.fetch(`${resolved.url}/v1/units/cancel`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ handles }),
            signal: ctx.signal,
          });
        },
      };
    },
  });
}

/** The checks this tour does not need: the worker handoff and the race, which start processes. */
const SLOW = [
  "summon.argv.round-trip",
  "summon.handoff.started",
  "summon.handoff.released",
  "summon.handoff.drained",
  "summon.handoff.scale-down",
  "summon.handoff.shared-unit",
  "summon.cas.one-call",
].map((id) => ({ id, reason: "not this tour's" }));

/** Runs the kit on a provider over a fresh fake, and reads the two capacity checks. */
async function kit(full: "gated" | "always", maxUnits = MAX_UNITS) {
  const fake = await platform(maxUnits);
  try {
    const report: ConformanceReport = await runProviderConformance(
      provider(full),
      { config: { url: fake.url }, platform: fake, driver: config, skip: SLOW },
    );
    return {
      capacity: Object.fromEntries(
        report.checks
          .filter((one) => one.id.startsWith("summon.capacity."))
          .map((one) => [one.id, one.status]),
      ),
      failedElsewhere: report.checks
        .filter(
          (one) =>
            one.status === "fail" && !one.id.startsWith("summon.capacity."),
        )
        .map((one) => `${one.id}: ${one.detail ?? ""}`),
    };
  } finally {
    await fake.close();
  }
}

const gated = await kit("gated");
show("a provider that answers at-capacity from summon 0.3", gated);
checkEqual(
  "both capacity checks pass: throttled under 0.2, at-capacity under 0.3 and at no cost; no other check failed",
  gated,
  {
    capacity: {
      "summon.capacity.version-gate": "pass",
      "summon.capacity.no-cost": "pass",
    },
    failedElsewhere: [],
  },
);
const always = await kit("always");
show("a provider that answers at-capacity whatever was negotiated", always);
checkEqual(
  "it fails the version gate alone: a controller of summon 0.2 does not know the answer",
  [always.capacity["summon.capacity.version-gate"], always.failedElsewhere],
  ["fail", []],
);
const tight = await kit("gated", 3);
show("the same provider over a fake whose ceiling is 3", tight);
checkEqual(
  "a ceiling under what the kit's other groups start fails them: the 16 concurrent calls met it",
  tight.failedElsewhere.map((line) => line.split(":")[0]),
  ["summon.concurrency.distinct-ids"],
);

summary();
