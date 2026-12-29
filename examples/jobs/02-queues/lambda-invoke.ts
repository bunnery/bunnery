/**
 * Summoning a worker as a Lambda invocation: `lambdaInvoke` from
 * `@bunnery/jobs/providers/aws`, one asynchronous invoke per summoned unit,
 * and the function's handler that runs the worker inside the invocation.
 *
 * ```bash
 * bun 02-queues/lambda-invoke.ts
 * ```
 *
 * ```ts
 * // The producer.
 * summon: { emails: { summoner: lambdaInvoke({ region: "eu-west-1", functionName: "jobs-worker" }) } }
 *
 * // The function's handler.
 * const summon = summonedFromArgs(event[SUMMON_PAYLOAD_KEY]?.argv ?? []);
 * const worker = workers.worker("emails", send, { summon });
 * await runSummoned(worker, { summon, mode: "in-invocation", deadline: Date.now() + context.getRemainingTimeInMillis() });
 * ```
 *
 * Nothing here reaches AWS: `endpoint` points at a local stand-in for
 * Lambda's API, which answers `202` and then runs the handler in this
 * process, as Lambda would run it in the function, and the credentials are
 * placeholders.
 *
 * The points that are easy to get wrong:
 *
 * - **The summon is in the payload, not on `process.argv`**: pass what
 *   `summonedFromArgs(argv)` reads to the worker and to `runSummoned` both.
 * - **The function's `BunJobs` has no `summon` policies** of its own.
 * - **The policy's `env` is refused**: a function's environment is its own.
 * - **An inactive function is `unavailable` for 30 s** while Lambda wakes it.
 */
import type { SummonedExit } from "@bunnery/jobs";
import { noopLogger } from "@bunnery/common";
import { BunJobs, runSummoned, summonedFromArgs } from "@bunnery/jobs";
import { lambdaInvoke, SUMMON_PAYLOAD_KEY } from "@bunnery/jobs/providers/aws";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Summoning a worker as a Lambda invocation: lambdaInvoke");

const driver = crossProcessDriver();
const namespace = exampleNamespace("examples-lambda-invoke");
const opened: BunJobs[] = [];

/** What the worker sent. */
const sent: string[] = [];

/** The function's own context: no summon policies. */
const workers = new BunJobs({ namespace, driver, logger: noopLogger });
opened.push(workers);

/** The event Lambda hands the handler. */
interface SummonEvent {
  /** The summon, under {@link SUMMON_PAYLOAD_KEY}. */
  [SUMMON_PAYLOAD_KEY]?: { argv: string[] };
}

/** The function's handler, as it would be deployed. */
async function handler(
  event: SummonEvent,
  context: { getRemainingTimeInMillis: () => number },
): Promise<SummonedExit> {
  const summon = summonedFromArgs(event[SUMMON_PAYLOAD_KEY]?.argv ?? []);
  const worker = workers.worker(
    "emails",
    (job: { data: { to: string } }) => {
      sent.push(job.data.to);
      return Promise.resolve();
    },
    { ...(summon === undefined ? {} : { summon }) },
  );
  return await runSummoned(worker, {
    ...(summon === undefined ? {} : { summon }),
    mode: "in-invocation",
    deadline: Date.now() + context.getRemainingTimeInMillis(),
    // Short, for the example: the queue is idle once the job is done.
    idleFor: 300,
    idleCheckInterval: 100,
  });
}

/** How the stand-in behaves. */
let functionState: "Active" | "Inactive" = "Active";
/** What each invocation the stand-in ran resolved with. */
const invocations: Promise<SummonedExit>[] = [];
/** The invoke requests it received. */
const invokes: { invocationType: string | null; payload: SummonEvent }[] = [];

// A stand-in for Lambda's REST API.
const lambda = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (
      request.method === "POST" &&
      pathname === "/2015-03-31/functions/jobs-worker/invocations"
    ) {
      if (functionState === "Inactive") {
        return Response.json(
          { Type: "User", message: "The function is inactive" },
          {
            status: 502,
            headers: { "x-amzn-errortype": "ResourceNotReadyException" },
          },
        );
      }
      const payload = (await request.json()) as SummonEvent;
      invokes.push({
        invocationType: request.headers.get("x-amz-invocation-type"),
        payload,
      });
      // Lambda answers at once, and runs the function afterwards.
      const started = Date.now();
      invocations.push(
        handler(payload, {
          getRemainingTimeInMillis: () => 60_000 - (Date.now() - started),
        }),
      );
      return new Response(null, {
        status: 202,
        headers: { "x-amzn-requestid": "6f1a2b3c-request-id" },
      });
    }
    if (
      request.method === "GET" &&
      pathname === "/2015-03-31/functions/jobs-worker/configuration"
    ) {
      return Response.json({
        FunctionName: "jobs-worker",
        State: functionState,
        Timeout: 60,
      });
    }
    if (
      request.method === "GET" &&
      pathname === "/2019-09-25/functions/jobs-worker/event-invoke-config"
    ) {
      // No event-invoke config: Lambda's default of two retries.
      return Response.json(
        { Type: "User", message: "no config" },
        {
          status: 404,
          headers: { "x-amzn-errortype": "ResourceNotFoundException" },
        },
      );
    }
    return new Response(null, { status: 404 });
  },
});

/** The provider's options, for the stand-in. */
const OPTIONS = {
  region: "eu-west-1",
  functionName: "jobs-worker",
  // Placeholders: the stand-in checks no signature.
  credentials: {
    accessKeyId: "AKIDEXAMPLEPLACEHOLDER",
    secretAccessKey: "placeholder-secret-not-a-key",
  },
  endpoint: `http://127.0.0.1:${lambda.port}`,
};

/** The producer's context, summoning `emails` through Lambda; no trigger runs on its own. */
function producer(label: string, env: Record<string, string> = {}): BunJobs {
  const jobs = new BunJobs({
    namespace,
    driver,
    logger: noopLogger,
    summon: {
      emails: {
        summoner: lambdaInvoke(OPTIONS),
        env,
        triggers: { onAdd: false, events: false, poll: false },
      },
    },
  });
  opened.push(jobs);
  show("producer", label);
  return jobs;
}

try {
  step(
    "1. A job waiting invokes the function once, asynchronously, with the summon in the payload",
  );
  const jobs = producer("main");
  await jobs.queue("emails").add("welcome", { to: "ada@example.com" });
  const result = await jobs.summonController("emails").check({ force: true });
  if (result.action !== "summoned") {
    throw new Error(`expected an attempt, the check answered ${result.action}`);
  }
  checkEqual("the attempt started", result.outcome, "started");
  checkEqual(
    "one Event invoke",
    invokes.map((one) => one.invocationType),
    ["Event"],
  );
  const argv = invokes[0]?.payload[SUMMON_PAYLOAD_KEY]?.argv ?? [];
  show("payload argv", argv);
  check(
    "the payload carries the attempt id",
    argv.includes(`--bun-jobs-summon-id=${result.id}`),
  );
  check(
    "and asks for in-invocation: Lambda sends no stop signal",
    argv.includes("--bun-jobs-summon-mode=in-invocation"),
  );

  step(
    "2. The handler runs the worker inside the invocation, and returns once the queue is idle",
  );
  const exit = await invocations[0];
  show("exit", exit);
  checkEqual(
    "it resolved idle, exit code 0",
    { reason: exit.reason, code: exit.code },
    { reason: "idle", code: 0 },
  );
  checkEqual("the job ran in the invocation", sent, ["ada@example.com"]);

  step("3. A policy with env is refused when the controller is built");
  await checkRejects(
    "env on the policy",
    () => producer("env", { APP_ENV: "staging" }),
    {
      name: "ConfigError",
      message:
        /^The summoner refused this policy: a Lambda function's environment is its own configuration, not the invocation's: set the policy's env on the function instead$/,
    },
  );

  step("4. An inactive function is unavailable, retried in 30 s");
  functionState = "Inactive";
  await jobs.queue("emails").add("welcome", { to: "grace@example.com" });
  const inactive = await jobs.summonController("emails").check({ force: true });
  checkEqual(
    "unavailable",
    inactive.action === "summoned" ? inactive.outcome : inactive.action,
    "unavailable",
  );

  step(
    "5. validate() warns about the inactive function and Lambda's default retries",
  );
  const checks = await lambdaInvoke(OPTIONS).validate();
  show("checks", checks);
  checkEqual(
    "credentials pass, the function and its retries warn",
    checks.map((one) => `${one.id}:${one.status}`),
    ["credentials:pass", "function:warn", "async-retries:warn"],
  );
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await lambda.stop(true);
}

summary();
