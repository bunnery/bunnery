/**
 * Summoning a worker on Google Cloud Run jobs: `cloudRunJob` from
 * `@bunnery/jobs/providers/google`, a job execution per unit through
 * `jobs.run` with overrides.
 *
 * ```bash
 * bun 02-queues/cloud-run-job.ts
 * ```
 *
 * ```ts
 * summon: { emails: { summoner: cloudRunJob({ project: "my-project", region: "europe-west1", job: "jobs-worker" }) } }
 * ```
 *
 * Nothing here reaches Google: `endpoint` points at a local stand-in for the
 * Cloud Run Admin API, which starts nothing, and the token is a placeholder
 * handed over by a function.
 *
 * The points that are easy to get wrong:
 *
 * - **The summon arguments become the container's `args`**: the image's
 *   entry point must start the worker.
 * - **`count` is the task count and `maxLifetime` each task's timeout**, in
 *   seconds, at most 168 hours.
 * - **A rate limit is `throttled`**, waiting what Google's `RetryInfo` asks;
 *   the attempt is `unavailable` and does not count against the circuit.
 *   A `RESOURCE_QUOTA_EXCEEDED` is a `quota`: `unavailable` too, and
 *   counted.
 * - **A run whose operation has already failed out of capacity started
 *   nothing**: the attempt is `unavailable` with the operation's code, and
 *   counted, where a rate limit is not.
 * - **A job with several containers needs `container`**, the one the
 *   summon arguments and env go to.
 * - **`validate()` asks Cloud Run which permissions the identity holds**,
 *   and fails without `run.jobs.runWithOverrides`.
 */
import { noopLogger } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { cloudRunJob } from "@bunnery/jobs/providers/google";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { callContext, summonRequest } from "./helpers/local-calls";

title("Summoning a worker on Google Cloud Run jobs: cloudRunJob");

const driver = crossProcessDriver();
const namespace = exampleNamespace("examples-cloud-run-job");
const opened: BunJobs[] = [];

/** The job's resource name. */
const JOB = "projects/my-project/locations/europe-west1/jobs/jobs-worker";

/** Every `jobs.run` body the stand-in received. */
const runs: {
  overrides: {
    containerOverrides: { args: string[]; env: { name: string }[] }[];
    taskCount: number;
    timeout: string;
  };
}[] = [];
/** How the next run is refused, if at all. */
let refuse: "throttled" | "quota" | "operation-failed" | undefined;
/** The job's containers. */
let containers = [{ name: "worker" }];
/** The permissions the stand-in's identity holds. */
let held = [
  "run.jobs.runWithOverrides",
  "run.executions.get",
  "run.executions.cancel",
];

// A stand-in for the Cloud Run Admin API.
const cloudRun = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (request.headers.get("authorization") !== "Bearer placeholder-token") {
      return Response.json(
        { error: { code: 401, status: "UNAUTHENTICATED" } },
        { status: 401 },
      );
    }
    if (path === `/v2/${JOB}`) {
      return Response.json({
        name: JOB,
        template: { template: { containers } },
      });
    }
    if (path === `/v2/${JOB}:testIamPermissions`) {
      const body = (await request.json()) as { permissions: string[] };
      return Response.json({
        permissions: body.permissions.filter((one) => held.includes(one)),
      });
    }
    if (path === `/v2/${JOB}:run`) {
      const refusal = refuse;
      refuse = undefined;
      if (refusal === "quota") {
        return Response.json(
          {
            error: {
              code: 429,
              status: "RESOURCE_EXHAUSTED",
              details: [
                {
                  "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                  reason: "RESOURCE_QUOTA_EXCEEDED",
                },
              ],
            },
          },
          { status: 429 },
        );
      }
      if (refusal === "operation-failed") {
        // An operation that is already over: code 8, RESOURCE_EXHAUSTED.
        return Response.json({
          name: "projects/my-project/locations/europe-west1/operations/op-failed",
          done: true,
          error: { code: 8, message: "no capacity in the region" },
        });
      }
      if (refusal === "throttled") {
        return Response.json(
          {
            error: {
              code: 429,
              status: "RESOURCE_EXHAUSTED",
              details: [
                {
                  "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                  reason: "RATE_LIMIT_EXCEEDED",
                },
                {
                  "@type": "type.googleapis.com/google.rpc.RetryInfo",
                  retryDelay: "30s",
                },
              ],
            },
          },
          { status: 429 },
        );
      }
      runs.push((await request.json()) as (typeof runs)[number]);
      return Response.json({
        name: `projects/my-project/locations/europe-west1/operations/op-${runs.length}`,
        metadata: { name: `${JOB}/executions/jobs-worker-0000${runs.length}` },
      });
    }
    return Response.json(
      { error: { code: 404, status: "NOT_FOUND" } },
      { status: 404 },
    );
  },
});

/** The stand-in's origin and the placeholder token. */
const ACCESS = {
  project: "my-project",
  region: "europe-west1",
  job: "jobs-worker",
  credentials: () => "placeholder-token",
  endpoint: `http://127.0.0.1:${cloudRun.port}`,
};

/** A producer whose queue `emails` summons with `cloudRunJob`; no trigger runs on its own. */
function producer(label: string): BunJobs {
  const jobs = new BunJobs({
    namespace: `${namespace}-${label}`,
    driver,
    logger: noopLogger,
    summon: {
      emails: {
        summoner: cloudRunJob(ACCESS),
        env: { APP_ENV: "production" },
        maxLifetime: 900_000,
        triggers: { onAdd: false, events: false, poll: false },
      },
    },
  });
  opened.push(jobs);
  return jobs;
}

/** Adds a job and forces one check, answering its outcome. */
async function summonOnce(jobs: BunJobs): Promise<string> {
  await jobs.queue("emails").add("welcome", { to: "ada@example.com" });
  const result = await jobs.summonController("emails").check({ force: true });
  return result.action === "summoned" ? result.outcome : result.action;
}

try {
  step("1. A waiting job runs the job, with the summon arguments as its args");
  const jobs = producer("run");
  checkEqual("the attempt started", await summonOnce(jobs), "started");
  const { overrides } = runs[0]!;
  const [container] = overrides.containerOverrides;
  show("args", container!.args.slice(0, 2));
  check(
    "the args are the summon arguments",
    container!.args.length > 0 &&
      container!.args.every((arg) => arg.startsWith("--bun-jobs-summon-")),
  );
  checkEqual(
    "the policy's env",
    container!.env.map((one) => one.name),
    ["APP_ENV"],
  );
  checkEqual("one task", overrides.taskCount, 1);
  checkEqual("maxLifetime as the task's timeout", overrides.timeout, "900s");

  step("2. A rate limit is throttled: the attempt is unavailable");
  refuse = "throttled";
  const throttled = producer("throttled");
  checkEqual(
    "the attempt is unavailable",
    await summonOnce(throttled),
    "unavailable",
  );
  checkEqual("nothing more ran", runs.length, 1);

  step("3. A spent quota is unavailable too, and counted");
  refuse = "quota";
  const spent = producer("quota");
  checkEqual(
    "the attempt is unavailable",
    await summonOnce(spent),
    "unavailable",
  );
  checkEqual(
    "counted as one failure",
    (await spent.summonController("emails").status()).failures,
    1,
  );

  step("4. An operation already failed out of capacity started nothing");
  refuse = "operation-failed";
  const full = producer("capacity");
  checkEqual(
    "the attempt is unavailable",
    await summonOnce(full),
    "unavailable",
  );
  const fullStatus = await full.summonController("emails").status();
  checkEqual(
    "with the operation's code as its reason, counted like any unavailable",
    [fullStatus.last?.detail, fullStatus.failures],
    ["RESOURCE_EXHAUSTED", 1],
  );
  checkEqual("nothing more ran", runs.length, 1);

  step("5. count is the task count: two units are one execution of two tasks");
  const direct = await cloudRunJob(ACCESS).summon.summon(
    summonRequest(2),
    callContext(),
  );
  checkEqual("started", direct.status, "started");
  checkEqual("taskCount 2", runs.at(-1)?.overrides.taskCount, 2);

  step("6. A job with two containers: container names the worker's");
  containers = [{ name: "proxy" }, { name: "worker" }];
  const chosen = await cloudRunJob({
    ...ACCESS,
    container: "worker",
  }).summon.summon(summonRequest(), callContext());
  checkEqual("started", chosen.status, "started");
  checkEqual(
    "the overrides name it",
    (runs.at(-1)?.overrides.containerOverrides[0] as { name?: string }).name,
    "worker",
  );
  const unnamed = (await cloudRunJob(ACCESS).validate()).find(
    (one) => one.id === "container",
  );
  show("without container", unnamed);
  checkEqual("without container, validate() fails, saying why", unnamed, {
    id: "container",
    status: "fail",
    detail: "job jobs-worker has 2 containers: name the worker's in container",
  });
  containers = [{ name: "worker" }];

  step("7. validate() checks the job, its container and the permissions");
  const passing = await cloudRunJob(ACCESS).validate();
  checkEqual(
    "all pass",
    passing.map((one) => `${one.id}:${one.status}`),
    ["credentials:pass", "job:pass", "container:pass", "permissions:pass"],
  );
  held = ["run.executions.get", "run.executions.cancel"];
  const missing = await cloudRunJob(ACCESS).validate();
  show("permissions", missing.at(-1));
  checkEqual("without runWithOverrides it fails", missing.at(-1), {
    id: "permissions",
    status: "fail",
    detail: "missing run.jobs.runWithOverrides",
  });
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await cloudRun.stop(true);
}

summary();
