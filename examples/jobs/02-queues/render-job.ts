/**
 * Summoning a worker on Render: `renderJob` from
 * `@bunnery/jobs/providers/render`, a one-off job per unit on an existing
 * service's build.
 *
 * ```bash
 * bun 02-queues/render-job.ts
 * ```
 *
 * ```ts
 * summon: { emails: { summoner: renderJob({ service: "srv-cph1rs3idesc73a2b2mg", command: "bun worker.ts" }) } }
 * ```
 *
 * Nothing here reaches Render: `endpoint` points at a local stand-in for
 * Render's REST API, which starts nothing, and the key is a placeholder.
 *
 * The points that are easy to get wrong:
 *
 * - **The summon arguments follow `command`** in the job's `startCommand`,
 *   as plain words, so the line reads the same with or without a shell.
 * - **A job has no environment of its own**: it gets the service's, so a
 *   policy's `env` is refused when the controller is built.
 * - **A 429 waits what Render says**: the attempt is `unavailable`, and does
 *   not count against the circuit.
 */
import { noopLogger } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { renderJob } from "@bunnery/jobs/providers/render";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Summoning a worker on Render: renderJob");

const driver = crossProcessDriver();
const namespace = exampleNamespace("examples-render-job");
const opened: BunJobs[] = [];

/** The base service's id. */
const SERVICE = "srv-cph1rs3idesc73a2b2mg";

/** Every job create body the stand-in received. */
const creates: { startCommand: string; planId?: string }[] = [];
/** Whether the next create is refused as rate-limited. */
let limited = false;

// A stand-in for Render's REST API.
const render = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.headers.get("authorization") !== "Bearer placeholder-key") {
      return Response.json({ message: "unauthorized" }, { status: 401 });
    }
    if (request.method === "GET" && path === `/v1/services/${SERVICE}`) {
      return Response.json({
        id: SERVICE,
        type: "background_worker",
        suspended: "not_suspended",
      });
    }
    if (request.method === "POST" && path === `/v1/services/${SERVICE}/jobs`) {
      if (limited) {
        limited = false;
        return Response.json(
          { message: "rate limit exceeded" },
          { status: 429, headers: { "retry-after": "30" } },
        );
      }
      creates.push((await request.json()) as (typeof creates)[number]);
      return Response.json(
        {
          id: `job-${String(creates.length).padStart(20, "0")}`,
          serviceId: SERVICE,
          status: "pending",
        },
        { status: 201 },
      );
    }
    return Response.json({ message: "not found" }, { status: 404 });
  },
});

/** The stand-in's base URL and the placeholder key. */
const ACCESS = {
  service: SERVICE,
  command: "bun worker.ts",
  apiKey: "placeholder-key",
  endpoint: `http://127.0.0.1:${render.port}/v1`,
};

/** A producer whose queue `emails` summons with `renderJob`; no trigger runs on its own. */
function producer(label: string, env?: Record<string, string>): BunJobs {
  const jobs = new BunJobs({
    namespace: `${namespace}-${label}`,
    driver,
    logger: noopLogger,
    summon: {
      emails: {
        summoner: renderJob({ ...ACCESS, plan: "starter" }),
        ...(env === undefined ? {} : { env }),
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
    "1. A waiting job creates a job: the command, then the summon arguments",
  );
  const jobs = producer("start");
  checkEqual("the attempt started", await summonOnce(jobs), "started");
  const { startCommand, planId } = creates[0];
  const words = startCommand.split(" ");
  show("startCommand", `${words.slice(0, 4).join(" ")} …`);
  checkEqual("the command comes first", words.slice(0, 2), [
    "bun",
    "worker.ts",
  ]);
  check(
    "then the summon arguments, each a plain word",
    words.length > 2 &&
      words.slice(2).every((word) => /^--bun-jobs-summon-[\w.=-]+$/.test(word)),
  );
  checkEqual("the plan is sent as planId", planId, "starter");

  step("2. A 429 is throttled: the attempt is unavailable, and starts nothing");
  limited = true;
  const busy = producer("limited");
  checkEqual(
    "the attempt is unavailable",
    await summonOnce(busy),
    "unavailable",
  );
  checkEqual("nothing more started", creates.length, 1);

  step("3. A policy's env is refused: a job takes its service's");
  await checkRejects(
    "env on the policy",
    () => producer("env", { APP_ENV: "production" }),
    {
      name: "ConfigError",
      message:
        /^The summoner refused this policy: a Render job's environment is its base service's: set the policy's env on the service instead$/,
    },
  );

  step("4. validate() checks the key and the service");
  checkEqual(
    "both pass",
    (await renderJob(ACCESS).validate()).map(
      (one) => `${one.id}:${one.status}`,
    ),
    ["apiKey:pass", "service:pass"],
  );
  checkEqual(
    "a wrong key fails",
    await renderJob({ ...ACCESS, apiKey: "wrong-key" }).validate(),
    [{ id: "apiKey", status: "fail", detail: "Render answered 401" }],
  );
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await render.stop(true);
}

summary();
