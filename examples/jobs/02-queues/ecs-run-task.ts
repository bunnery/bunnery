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
 * - **`"FARGATE_SPOT"` is a capacity provider**, not a launch type, and
 *   `stopTimeout` is the grace it declares.
 * - **A token ECS has seen is `deduped`**: its `ConflictException` names the
 *   tasks the first call started.
 * - **A 200 that started no task is `unavailable`**, with ECS's reason.
 * - **ECS's code decides the kind**: `ThrottlingException` is throttled (not
 *   counted, held back 2 s), `ClusterNotFoundException` misconfigured and
 *   `AccessDeniedException` auth, both opening the circuit at once.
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

/** How the stand-in answers the next RunTask calls, in order; empty answers normally. */
const runTaskAnswers: (
  "conflict" | "no-capacity" | "throttled" | "no-cluster" | "denied"
)[] = [];

/** An ECS error answer: JSON 1.1's `__type`, with a 400 as ECS sends them. */
function ecsError(type: string, extra: Record<string, unknown> = {}): Response {
  return Response.json(
    { __type: type, message: "placeholder message", ...extra },
    {
      status: 400,
      headers: { "content-type": "application/x-amz-json-1.1" },
    },
  );
}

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
        switch (runTaskAnswers.shift()) {
          case "conflict":
            // The token was used before: ECS names the tasks it started.
            return ecsError("ConflictException", {
              resourceIds: [
                "arn:aws:ecs:eu-west-1:000000000000:task/jobs/0f1e2d3c",
              ],
            });
          case "no-capacity":
            return answer({
              tasks: [],
              failures: [{ arn: "", reason: "RESOURCE:MEMORY" }],
            });
          case "throttled":
            return ecsError("ThrottlingException");
          case "no-cluster":
            return ecsError("ClusterNotFoundException");
          case "denied":
            return ecsError("AccessDeniedException");
          default:
            break;
        }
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
  more: Partial<Parameters<typeof ecsRunTask>[0]> = {},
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
          ...more,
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

  /** Adds a job to `jobs`' queue and forces one check, answering its outcome. */
  const summonOnce = async (jobs: BunJobs): Promise<string> => {
    await jobs.queue("emails").add("welcome", { to: "lin@example.com" });
    const checked = await jobs
      .summonController("emails")
      .check({ force: true });
    return checked.action === "summoned" ? checked.outcome : checked.action;
  };

  step("5. Fargate Spot, a public IP and a longer stop timeout");
  const spot = context("spot", {}, "FARGATE_SPOT", {
    assignPublicIp: true,
    stopTimeout: 90_000,
  });
  checkEqual("the attempt started", await summonOnce(spot), "started");
  const spotRun = received.findLast((one) => one.action === "RunTask");
  checkEqual(
    "Spot is a capacity provider, not a launch type",
    [spotRun?.body.launchType, spotRun?.body.capacityProviderStrategy],
    [undefined, [{ capacityProvider: "FARGATE_SPOT", weight: 1 }]],
  );
  checkEqual(
    "assignPublicIp: ENABLED",
    (
      spotRun?.body.networkConfiguration as {
        awsvpcConfiguration: { assignPublicIp: string };
      }
    ).awsvpcConfiguration.assignPublicIp,
    "ENABLED",
  );
  const spotStatus = await spot.summonController("emails").status();
  checkEqual(
    "stopTimeout is the declared grace, and Spot is still a microVM",
    [
      spotStatus.summoner?.capabilities?.shutdown?.graceMs,
      spotStatus.summoner?.capabilities?.isolation?.boundary,
    ],
    [90_000, "microvm"],
  );

  step("6. A token ECS has seen: ConflictException names its tasks, deduped");
  runTaskAnswers.push("conflict");
  checkEqual(
    "deduped, nothing started twice",
    await summonOnce(context("conflict")),
    "deduped",
  );

  step("7. A 200 that started no task: unavailable, with ECS's reason");
  runTaskAnswers.push("no-capacity");
  const full = context("full");
  checkEqual("unavailable", await summonOnce(full), "unavailable");
  checkEqual(
    "the reason is ECS's",
    (await full.summonController("emails").status()).last?.detail,
    "RESOURCE:MEMORY",
  );

  step("8. ECS's errors, by their code");
  runTaskAnswers.push("throttled");
  const busy = context("throttled");
  checkEqual(
    "ThrottlingException: unavailable",
    await summonOnce(busy),
    "unavailable",
  );
  const busyStatus = await busy.summonController("emails").status();
  checkEqual(
    "not counted, and held back about 2 s",
    [busyStatus.failures, (busyStatus.backoffUntil ?? 0) - Date.now() > 1_000],
    [0, true],
  );
  for (const [answerAs, code] of [
    ["no-cluster", "ClusterNotFoundException"],
    ["denied", "AccessDeniedException"],
  ] as const) {
    runTaskAnswers.push(answerAs);
    const broken = context(answerAs);
    checkEqual(`${code}: failed`, await summonOnce(broken), "failed");
    const brokenStatus = await broken.summonController("emails").status();
    checkEqual(
      `${code}: the circuit opens at once, the code as the detail`,
      [brokenStatus.circuitOpenUntil !== undefined, brokenStatus.last?.detail],
      [true, code],
    );
  }
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await ecs.stop(true);
}

summary();
