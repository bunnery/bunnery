/**
 * Summoning a worker on Azure Container Apps jobs: `acaJob` from
 * `@bunnery/jobs/providers/azure`, a job execution per unit through
 * `jobs/start`.
 *
 * ```bash
 * bun 02-queues/aca-job.ts
 * ```
 *
 * ```ts
 * summon: { emails: { summoner: acaJob({ subscription: "00000000-0000-0000-0000-000000000000", resourceGroup: "jobs", job: "jobs-worker" }) } }
 * ```
 *
 * Nothing here reaches Azure: `endpoint` points at a local stand-in for
 * Azure Resource Manager, which starts nothing, and the token is a
 * placeholder handed over by a function.
 *
 * The points that are easy to get wrong:
 *
 * - **A start's template replaces the job's**, so `acaJob` reads the job
 *   and sends its template back: the summon arguments after the worker
 *   container's `args`, its secret references kept by name.
 * - **ARM's code decides before its status**: a `QuotaExceeded` answered
 *   with a 409 is a quota, not a conflict; the attempt is `unavailable` and
 *   does not count against the circuit.
 * - **`validate()` reads the job**: its trigger, its container and its
 *   `replicaTimeout`, which a start cannot change.
 */
import { noopLogger } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { acaJob } from "@bunnery/jobs/providers/azure";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Summoning a worker on Azure Container Apps jobs: acaJob");

const driver = crossProcessDriver();
const namespace = exampleNamespace("examples-aca-job");
const opened: BunJobs[] = [];

/** The job's path under Azure Resource Manager. */
const JOB =
  "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/jobs/providers/Microsoft.App/jobs/jobs-worker";

/** One container of a start's template, as far as this example reads it. */
interface Container {
  /** Its name. */
  name: string;
  /** Its arguments. */
  args?: string[];
  /** Its environment. */
  env?: { name: string; value?: string; secretRef?: string }[];
}

/** Every `jobs/start` body the stand-in received. */
const starts: { containers: Container[] }[] = [];
/** Whether the next start is refused as a spent quota. */
let quota = false;

// A stand-in for Azure Resource Manager's Container Apps jobs API.
const arm = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (request.headers.get("authorization") !== "Bearer placeholder-token") {
      return Response.json(
        { error: { code: "InvalidAuthenticationToken" } },
        { status: 401 },
      );
    }
    if (request.method === "GET" && path === JOB) {
      return Response.json({
        name: "jobs-worker",
        properties: {
          configuration: { triggerType: "Manual", replicaTimeout: 1_800 },
          template: {
            containers: [
              {
                name: "worker",
                image: "jobsacr.azurecr.io/worker:latest",
                args: ["worker.ts"],
                env: [{ name: "DATABASE_URL", secretRef: "database-url" }],
              },
            ],
          },
        },
      });
    }
    if (request.method === "POST" && path === `${JOB}/start`) {
      if (quota) {
        quota = false;
        return Response.json(
          { error: { code: "QuotaExceeded" } },
          { status: 409 },
        );
      }
      starts.push((await request.json()) as (typeof starts)[number]);
      const name = `jobs-worker-0000${starts.length}`;
      return Response.json({ id: `${JOB}/executions/${name}`, name });
    }
    return Response.json(
      { error: { code: "ResourceNotFound" } },
      { status: 404 },
    );
  },
});

/** The stand-in's origin and the placeholder token. */
const ACCESS = {
  subscription: "00000000-0000-0000-0000-000000000000",
  resourceGroup: "jobs",
  job: "jobs-worker",
  credentials: () => "placeholder-token",
  endpoint: `http://127.0.0.1:${arm.port}`,
};

/** A producer whose queue `emails` summons with `acaJob`; no trigger runs on its own. */
function producer(label: string): BunJobs {
  const jobs = new BunJobs({
    namespace: `${namespace}-${label}`,
    driver,
    logger: noopLogger,
    summon: {
      emails: {
        summoner: acaJob(ACCESS),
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
  step(
    "1. A waiting job starts the job, its template sent back with the summon arguments",
  );
  const jobs = producer("start");
  checkEqual("the attempt started", await summonOnce(jobs), "started");
  const [container] = starts[0]!.containers;
  show("args", container!.args!.slice(0, 3));
  checkEqual(
    "the container's own args come first",
    container!.args![0],
    "worker.ts",
  );
  check(
    "then the summon arguments",
    container!.args!.length > 1 &&
      container!
        .args!.slice(1)
        .every((arg) => arg.startsWith("--bun-jobs-summon-")),
  );
  checkEqual(
    "the job's secret reference is kept, beside the policy's env",
    container!.env,
    [
      { name: "DATABASE_URL", secretRef: "database-url" },
      { name: "APP_ENV", value: "production" },
    ],
  );

  step("2. A QuotaExceeded on a 409 is a quota: the attempt is unavailable");
  quota = true;
  const spent = producer("quota");
  checkEqual(
    "the attempt is unavailable",
    await summonOnce(spent),
    "unavailable",
  );
  checkEqual("nothing more started", starts.length, 1);

  step(
    "3. validate() reads the job: its trigger, its container and its timeout",
  );
  const checks = await acaJob(ACCESS).validate();
  show(
    "checks",
    checks.map((one) => `${one.id}:${one.status}`),
  );
  checkEqual(
    "all pass",
    checks.map((one) => `${one.id}:${one.status}`),
    [
      "credentials:pass",
      "job:pass",
      "trigger:pass",
      "container:pass",
      "replica-timeout:pass",
    ],
  );
  checkEqual(
    "a missing container fails",
    (await acaJob({ ...ACCESS, container: "web" }).validate()).find(
      (one) => one.id === "container",
    ),
    {
      id: "container",
      status: "fail",
      detail: "job jobs-worker has no container web",
    },
  );
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await arm.stop(true);
}

summary();
