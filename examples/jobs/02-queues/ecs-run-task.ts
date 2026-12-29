/**
 * Summoning a worker as an ECS task: `ecsRunTask` from
 * `@bunnery/jobs/providers/aws`, one `RunTask` per summoned unit.
 *
 * ```bash
 * bun 02-queues/ecs-run-task.ts
 * ```
 *
 * ```ts
 * summon: {
 *   emails: {
 *     summoner: ecsRunTask({
 *       region: "eu-west-1", cluster: "jobs", taskDefinition: "jobs-worker:3",
 *       container: "worker", subnets: ["subnet-0abc"], securityGroups: ["sg-0abc"],
 *     }),
 *   },
 * },
 * ```
 *
 * Nothing here reaches AWS: `endpoint` points the provider at a local
 * stand-in for the ECS API, which records what it is sent and starts
 * nothing, and the credentials are placeholders.
 *
 * The points that are easy to get wrong:
 *
 * - **The container's `entryPoint` starts the worker.** The summon arguments
 *   become the container's `command`, so they reach the script after it.
 * - **The attempt id is RunTask's `clientToken`**: a retried call starts no
 *   second task.
 * - **RunTask caps the overrides at 8,192 characters**, arguments and env
 *   together: a policy over it is refused when the controller is built.
 * - **The isolation it declares follows `capacity`**: Fargate gives each
 *   task its own kernel (`"microvm"`); EC2 capacity is `"container"`.
 */
import { noopLogger } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { ecsRunTask } from "@bunnery/jobs/providers/aws";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Summoning a worker as an ECS task: ecsRunTask");

/** What the stand-in was sent, by action. */
const received: {
  action: string;
  authorization: string;
  body: Record<string, unknown>;
}[] = [];

// A stand-in for the ECS JSON API: it answers as ECS does, and starts nothing.
const ecs = Bun.serve({
  port: 0,
  async fetch(request) {
    const action =
      (request.headers.get("x-amz-target") ?? "").split(".")[1] ?? "";
    const body = (await request.json()) as Record<string, unknown>;
    received.push({
      action,
      authorization: request.headers.get("authorization") ?? "",
      body,
    });
    const answer = (value: unknown) =>
      Response.json(value, {
        headers: { "content-type": "application/x-amz-json-1.1" },
      });
    switch (action) {
      case "RunTask":
        return answer({
          tasks: [
            {
              taskArn: "arn:aws:ecs:eu-west-1:000000000000:task/jobs/0f1e2d3c",
              lastStatus: "PROVISIONING",
            },
          ],
          failures: [],
        });
      case "DescribeClusters":
        return answer({
          clusters: [{ clusterName: "jobs", status: "ACTIVE" }],
          failures: [],
        });
      case "DescribeTaskDefinition":
        return answer({
          taskDefinition: {
            containerDefinitions: [
              { name: "worker", entryPoint: ["bun", "worker.ts"] },
            ],
          },
        });
      default:
        return Response.json(
          { __type: "UnknownOperationException" },
          { status: 400 },
        );
    }
  },
});

/** The provider's options, for the stand-in. */
const OPTIONS = {
  region: "eu-west-1",
  cluster: "jobs",
  taskDefinition: "jobs-worker:3",
  container: "worker",
  subnets: ["subnet-0abc"],
  securityGroups: ["sg-0abc"],
  // Placeholders: the stand-in checks no signature.
  credentials: {
    accessKeyId: "AKIDEXAMPLEPLACEHOLDER",
    secretAccessKey: "placeholder-secret-not-a-key",
  },
  endpoint: `http://127.0.0.1:${ecs.port}`,
};

const driver = crossProcessDriver();
const opened: BunJobs[] = [];

/** A jobs context summoning `emails` through ECS; no trigger runs on its own. */
function context(
  label: string,
  env: Record<string, string> = {},
  capacity?: string,
): BunJobs {
  const jobs = new BunJobs({
    namespace: exampleNamespace(`examples-ecs-${label}`),
    driver,
    logger: noopLogger,
    summon: {
      emails: {
        summoner: ecsRunTask({
          ...OPTIONS,
          ...(capacity === undefined ? {} : { capacity }),
        }),
        env,
        triggers: { onAdd: false, events: false, poll: false },
      },
    },
  });
  opened.push(jobs);
  return jobs;
}

try {
  step(
    "1. A job waiting starts one task, signed, with the summon arguments as its command",
  );
  const jobs = context("run", { APP_ENV: "staging" });
  await jobs.queue("emails").add("welcome", { to: "ada@example.com" });
  const result = await jobs.summonController("emails").check({ force: true });
  if (result.action !== "summoned") {
    throw new Error(`expected an attempt, the check answered ${result.action}`);
  }
  show("outcome", result.outcome);
  checkEqual("the attempt started", result.outcome, "started");
  const run = received.find((one) => one.action === "RunTask");
  const override = (
    run?.body.overrides as {
      containerOverrides: { command: string[]; environment: unknown[] }[];
    }
  ).containerOverrides[0]!;
  show("command", override.command.slice(0, 2));
  checkEqual("the token is the attempt id", run?.body.clientToken, result.id);
  check(
    "the command carries the attempt id",
    override.command.includes(`--bun-jobs-summon-id=${result.id}`),
  );
  checkEqual("the policy's env is the container's", override.environment, [
    { name: "APP_ENV", value: "staging" },
  ]);
  checkEqual("Fargate is the default", run?.body.launchType, "FARGATE");
  check(
    "it is signed with SigV4 for ECS in the region",
    /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLEPLACEHOLDER\/\d{8}\/eu-west-1\/ecs\/aws4_request, /.test(
      run?.authorization ?? "",
    ),
  );

  step("2. What it declares, read from the status");
  const status = await jobs.summonController("emails").status();
  show("isolation", status.summoner?.capabilities?.isolation);
  checkEqual(
    "Fargate: a microVM per task",
    status.summoner?.capabilities?.isolation,
    {
      boundary: "microvm",
      perJob: false,
      egress: "open",
    },
  );
  checkEqual(
    "EC2 capacity: a container",
    (
      await context("ec2", {}, "ec2-workers")
        .summonController("emails")
        .status()
    ).summoner?.capabilities?.isolation?.boundary,
    "container",
  );

  step(
    "3. A policy whose overrides cannot fit RunTask is refused at construction",
  );
  await checkRejects(
    "an env of 9,000 characters",
    () => context("big", { PAYLOAD: "x".repeat(9_000) }),
    {
      name: "ConfigError",
      message:
        /^The summoner refused this policy: the task's overrides are \d+ characters, over RunTask's 8192: send fewer queues or less env$/,
    },
  );

  step(
    "4. validate() checks the cluster and the task definition, starting nothing",
  );
  const before = received.filter((one) => one.action === "RunTask").length;
  const checks = await ecsRunTask(OPTIONS).validate();
  show("checks", checks);
  checkEqual(
    "credentials, cluster and task definition pass",
    checks.map((one) => `${one.id}:${one.status}`),
    ["credentials:pass", "cluster:pass", "task-definition:pass"],
  );
  checkEqual(
    "no task was started",
    received.filter((one) => one.action === "RunTask").length,
    before,
  );
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await ecs.stop(true);
}

summary();
