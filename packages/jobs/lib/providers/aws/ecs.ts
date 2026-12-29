/** `ecsRunTask`: an ECS task per summoned unit, through `RunTask`. */
import type {
  ComputeProvider,
  ProviderCallContext,
  ProviderCheck,
  StandardSchemaV1,
  SummonCapabilities,
  SummonFacet,
  SummonRequest,
  UnitStatus,
} from "../../provider/index";
import type { AwsCredentialSource } from "../../provider/auth/index";
import type { Issue } from "./shared";
import { toStandardSchema } from "@bunnery/common";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "../../provider/index";
import {
  awsCall,
  awsError,
  awsErrorCode,
  credentialsFact,
  credentialsOption,
  endpointOption,
  optionalMs,
  REGION,
  requiredString,
} from "./shared";

/** What `ecsRunTask` takes. */
export interface EcsRunTaskOptions {
  /** The AWS region, e.g. `"eu-west-1"`. */
  region: string;
  /** The cluster's name or ARN. RunTask's idempotency tokens are scoped to it. */
  cluster: string;
  /** The task definition (`family`, `family:revision` or an ARN) whose container runs the summoned worker. */
  taskDefinition: string;
  /**
   * The container in it that runs the worker. Its `entryPoint` must start
   * the worker script, since the summon arguments become its `command`.
   */
  container: string;
  /** The subnets the task's network interface goes in (`awsvpc`): put them where the jobs backend is reachable. */
  subnets: string[];
  /** The security groups on the task's network interface, which must reach the jobs backend. */
  securityGroups: string[];
  /**
   * Where tasks run: `"FARGATE"` (default), `"FARGATE_SPOT"`, or the name of
   * a capacity provider of the cluster (EC2 or ECS Managed Instances). A
   * Fargate task is declared as a microVM boundary; any other capacity as a
   * container, since its tasks share an instance's kernel.
   */
  capacity?: string;
  /** Whether the task gets a public IP, for a subnet without a NAT gateway. Defaults to `false`. */
  assignPublicIp?: boolean;
  /**
   * The task definition's `stopTimeout`, in ms: how long ECS waits after
   * `SIGTERM` before killing the task, handed to the worker as its grace.
   * Defaults to `30_000`, at most `120_000`. Set the same value in the task
   * definition.
   */
  stopTimeout?: number;
  /** Where the credentials come from. Defaults to the AWS credential chain. */
  credentials?: AwsCredentialSource;
  /** The ECS API's origin, for tests and other partitions. Defaults to `https://ecs.<region>.amazonaws.com`. */
  endpoint?: string;
  /** How long a started task may take to register its worker before the attempt counts as lost, in ms. Defaults to `180_000`. */
  bootBudget?: number;
}

/** `ecsRunTask`'s validated config. */
export interface EcsRunTaskConfig {
  /** The region. */
  readonly region: string;
  /** The cluster. */
  readonly cluster: string;
  /** The task definition. */
  readonly taskDefinition: string;
  /** The worker's container. */
  readonly container: string;
  /** The subnets. */
  readonly subnets: readonly string[];
  /** The security groups. */
  readonly securityGroups: readonly string[];
  /** `"FARGATE"`, `"FARGATE_SPOT"` or a capacity provider's name. */
  readonly capacity: string;
  /** Whether the task gets a public IP. */
  readonly assignPublicIp: boolean;
  /** The grace after `SIGTERM`, in ms. */
  readonly stopTimeoutMs: number;
  /** Where the credentials come from; `undefined` for the chain. */
  readonly credentials: AwsCredentialSource | undefined;
  /** The ECS API's origin. */
  readonly endpoint: string;
  /** The boot budget, in ms. */
  readonly bootBudgetMs: number;
}

/** RunTask's limit on the serialised `overrides`, in characters. */
const ECS_OVERRIDES_LIMIT = 8_192;

/** The `x-amz-target` prefix of the ECS JSON API. */
const TARGET = "AmazonEC2ContainerServiceV20141113";

/** What ECS calls `startedBy` on the tasks this provider starts, for `ListTasks` filters. */
const STARTED_BY = "bun-jobs-summon";

/** A string list option: present, an array, not empty, every item a non-empty string. */
function stringList(
  given: Record<string, unknown>,
  name: string,
  issues: Issue[],
): string[] {
  const value = given[name];
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((item) => typeof item === "string" && item.length > 0)
  ) {
    issues.push({
      message: `${name} must be a list of one or more ids`,
      path: [name],
    });
    return [];
  }
  return [...(value as string[])];
}

/** Validates `ecsRunTask`'s options. */
function validate(
  input: unknown,
): { value: EcsRunTaskConfig } | { issues: Issue[] } {
  if (typeof input !== "object" || input === null) {
    return { issues: [{ message: "options are required", path: ["region"] }] };
  }
  const given = input as Record<string, unknown>;
  const issues: Issue[] = [];
  const region = requiredString(
    given,
    "region",
    issues,
    REGION,
    'a region such as "eu-west-1"',
  );
  const cluster = requiredString(given, "cluster", issues);
  const taskDefinition = requiredString(given, "taskDefinition", issues);
  const container = requiredString(given, "container", issues);
  const subnets = stringList(given, "subnets", issues);
  const securityGroups = stringList(given, "securityGroups", issues);
  let capacity = "FARGATE";
  if (given.capacity !== undefined) {
    if (typeof given.capacity !== "string" || given.capacity.length === 0) {
      issues.push({
        message: "capacity must be a capacity provider's name",
        path: ["capacity"],
      });
    } else {
      capacity = given.capacity;
    }
  }
  if (
    given.assignPublicIp !== undefined &&
    typeof given.assignPublicIp !== "boolean"
  ) {
    issues.push({
      message: "assignPublicIp must be true or false",
      path: ["assignPublicIp"],
    });
  }
  const stopTimeoutMs = optionalMs(
    given,
    "stopTimeout",
    30_000,
    2_000,
    120_000,
    issues,
  );
  const bootBudgetMs = optionalMs(
    given,
    "bootBudget",
    180_000,
    1_000,
    86_400_000,
    issues,
  );
  const credentials = credentialsOption(given, issues);
  const endpoint = endpointOption(
    given,
    `https://ecs.${region}.amazonaws.com`,
    issues,
  );
  if (issues.length > 0) return { issues };
  return {
    value: {
      region,
      cluster,
      taskDefinition,
      container,
      subnets: Object.freeze(subnets),
      securityGroups: Object.freeze(securityGroups),
      capacity,
      assignPublicIp: given.assignPublicIp === true,
      stopTimeoutMs,
      credentials,
      endpoint,
      bootBudgetMs,
    },
  };
}

/** The config schema `ecsRunTask` declares. */
const ecsRunTaskSchema: StandardSchemaV1<EcsRunTaskOptions, EcsRunTaskConfig> =
  toStandardSchema<EcsRunTaskOptions, EcsRunTaskConfig>(validate, {
    vendor: "bun-jobs",
  });

/** Whether tasks run on Fargate, whose every task has its own kernel. */
function onFargate(config: EcsRunTaskConfig): boolean {
  return config.capacity === "FARGATE" || config.capacity === "FARGATE_SPOT";
}

/** What ECS answers to `RunTask`. */
interface RunTaskAnswer {
  /** The tasks started, or none. */
  tasks?: {
    /** The task's ARN: the handle. */
    taskArn?: string;
  }[];
  /** Why tasks did not start, on a 200: ECS's way of saying it has no capacity. */
  failures?: {
    /** ECS's reason, e.g. `"RESOURCE:MEMORY"`. */
    reason?: string;
  }[];
}

/** What a `ConflictException` carries: the tasks an earlier call with the token started. */
interface ConflictAnswer {
  /** The tasks' ARNs. */
  resourceIds?: string[];
}

/** What ECS answers to `DescribeTasks`. */
interface DescribeTasksAnswer {
  /** The tasks it knows. */
  tasks?: {
    /** The task's ARN. */
    taskArn?: string;
    /** `PROVISIONING`, `PENDING`, `ACTIVATING`, `RUNNING`, `DEACTIVATING`, `STOPPING`, `DEPROVISIONING` or `STOPPED`. */
    lastStatus?: string;
    /** Why it stopped: `EssentialContainerExited`, `TaskFailedToStart`, `SpotInterruption`, … */
    stopCode?: string;
    /** Its containers, with their exit codes. */
    containers?: {
      /** The container's name. */
      name?: string;
      /** Its exit code, once stopped. */
      exitCode?: number;
    }[];
  }[];
}

/** ECS's task states, as the controller's. */
const STATES: Readonly<Record<string, UnitStatus["state"]>> = {
  PROVISIONING: "pending",
  PENDING: "pending",
  ACTIVATING: "pending",
  RUNNING: "running",
  DEACTIVATING: "exited",
  STOPPING: "exited",
  DEPROVISIONING: "exited",
  STOPPED: "exited",
};

/** ECS's stop codes, shown as a unit's detail: secret-free and code-shaped. */
const STOP_CODE = /^[a-z]{1,64}$/i;

/** One ECS API action, signed, through the call's context. */
async function ecs(
  config: EcsRunTaskConfig,
  ctx: ProviderCallContext,
  action: string,
  body: unknown,
) {
  return awsCall(
    {
      service: "ecs",
      label: "ECS",
      region: config.region,
      credentials: config.credentials,
      url: `${config.endpoint}/`,
      headers: {
        "content-type": "application/x-amz-json-1.1",
        "x-amz-target": `${TARGET}.${action}`,
      },
      body,
    },
    ctx,
  );
}

/** The same action, throwing the mapped `ProviderError` unless ECS answered OK. */
async function ecsOk(
  config: EcsRunTaskConfig,
  ctx: ProviderCallContext,
  action: string,
  body: unknown,
): Promise<unknown> {
  const answer = await ecs(config, ctx, action, body);
  if (!answer.response.ok) throw awsError("ECS", answer.response, answer.body);
  return answer.body;
}

/**
 * The task's `overrides`: the summon arguments as the container's `command`
 * (after its `entryPoint`) and the policy's env as its environment.
 *
 * @throws {ProviderError} `misconfigured` when they are over RunTask's
 *   8,192 characters: never cut.
 */
function overridesFor(
  config: EcsRunTaskConfig,
  request: Pick<SummonRequest, "argv" | "env">,
): unknown {
  const overrides = {
    containerOverrides: [
      {
        name: config.container,
        command: [...request.argv],
        environment: Object.entries(request.env).map(([name, value]) => ({
          name,
          value,
        })),
      },
    ],
  };
  const size = JSON.stringify(overrides).length;
  if (size > ECS_OVERRIDES_LIMIT) {
    throw new ProviderError(
      `the task's overrides are ${size} characters, over RunTask's ${ECS_OVERRIDES_LIMIT}: send fewer queues or less env`,
      "misconfigured",
    );
  }
  return overrides;
}

/** How long ECS remembers a `clientToken`, at most: a day. */
const TOKEN_TTL_MS = 86_400_000;

/** How many tokens a facet remembers the tasks of, oldest forgotten first. */
const TOKENS_REMEMBERED = 4_096;

/** Whether two lists of task ARNs hold the same tasks. */
function sameTasks(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((arn) => b.includes(arn));
}

/** The summon facet over a validated config. */
function ecsFacet(config: EcsRunTaskConfig): SummonFacet {
  // ECS answers a token it has seen, with the same parameters, by the tasks
  // the first call started, and says nothing more: the same 200. So each
  // token's tasks are remembered here, and the same tasks again are a repeat.
  const answered = new Map<
    string,
    { at: number; handles: readonly string[] }
  >();
  const capabilities: SummonCapabilities = {
    style: "launch",
    dedupe: {
      kind: "token",
      maxLength: 64,
      // RunTask's clientToken: up to 64 ASCII characters from 33 to 126.
      charset: "!-~",
      scope: "cluster",
      ttlMs: 86_400_000,
      strict: true,
    },
    passes: "argv",
    bootBudgetMs: config.bootBudgetMs,
    shutdown: {
      signal: "SIGTERM",
      graceMs: config.stopTimeoutMs,
      graceMaxMs: 120_000,
    },
    maxLifetimeMs: null,
    enforcesLifetime: false,
    maxCountPerCall: 10,
    isolation: {
      boundary: onFargate(config) ? "microvm" : "container",
      perJob: false,
      egress: "open",
    },
  };
  return {
    capabilities,

    // Measured once when the controller binds, on a sample as long as
    // every attempt's, and again on each call.
    preflight: (request) => {
      overridesFor(config, request);
    },

    // Everything sent is a function of the request's id: ECS refuses a
    // token reused with other parameters.
    summon: async (request, ctx) => {
      const overrides = overridesFor(config, request);
      const answer = await ecs(config, ctx, "RunTask", {
        cluster: config.cluster,
        taskDefinition: config.taskDefinition,
        count: request.count,
        clientToken: request.dedupeKey,
        startedBy: STARTED_BY,
        ...(onFargate(config) && config.capacity === "FARGATE"
          ? { launchType: "FARGATE" }
          : {
              capacityProviderStrategy: [
                { capacityProvider: config.capacity, weight: 1 },
              ],
            }),
        networkConfiguration: {
          awsvpcConfiguration: {
            subnets: config.subnets,
            securityGroups: config.securityGroups,
            assignPublicIp: config.assignPublicIp ? "ENABLED" : "DISABLED",
          },
        },
        overrides,
      });
      if (!answer.response.ok) {
        // The token was used before: the tasks it started are this attempt's.
        const resourceIds = (answer.body as ConflictAnswer | undefined)
          ?.resourceIds;
        if (
          awsErrorCode(answer.response, answer.body) === "ConflictException" &&
          Array.isArray(resourceIds) &&
          resourceIds.length > 0
        ) {
          return {
            status: "deduped",
            handles: resourceIds.filter((id) => typeof id === "string"),
          };
        }
        throw awsError("ECS", answer.response, answer.body);
      }
      const body = (answer.body ?? {}) as RunTaskAnswer;
      const handles = (body.tasks ?? [])
        .map((task) => task.taskArn)
        .filter((arn): arn is string => typeof arn === "string");
      if (handles.length === 0) {
        const reason = body.failures?.[0]?.reason;
        return {
          status: "unavailable",
          reason:
            typeof reason === "string" && reason !== ""
              ? reason
              : "RunTask started no task",
        };
      }
      const now = ctx.now();
      const before = answered.get(request.dedupeKey);
      if (
        before !== undefined &&
        now - before.at < TOKEN_TTL_MS &&
        sameTasks(before.handles, handles)
      ) {
        return { status: "deduped", handles };
      }
      answered.delete(request.dedupeKey);
      answered.set(request.dedupeKey, { at: now, handles });
      if (answered.size > TOKENS_REMEMBERED) {
        answered.delete(answered.keys().next().value!);
      }
      return { status: "started", handles };
    },

    status: async (handles, ctx) => {
      const body = (await ecsOk(config, ctx, "DescribeTasks", {
        cluster: config.cluster,
        tasks: handles,
      })) as DescribeTasksAnswer | undefined;
      const tasks = body?.tasks ?? [];
      return handles.map((handle): UnitStatus => {
        const task = tasks.find((one) => one.taskArn === handle);
        if (task === undefined) return { handle, state: "unknown" };
        const stopCode = task.stopCode;
        const exitCode = task.containers?.find(
          (one) => one.name === config.container,
        )?.exitCode;
        const state =
          stopCode === "TaskFailedToStart"
            ? "failed"
            : (STATES[task.lastStatus ?? ""] ?? "unknown");
        return {
          handle,
          state,
          ...(typeof exitCode === "number" ? { exitCode } : {}),
          ...(typeof stopCode === "string" && STOP_CODE.test(stopCode)
            ? { detail: stopCode }
            : {}),
        };
      });
    },

    cancel: async (handles, ctx) => {
      for (const task of handles) {
        await ecsOk(config, ctx, "StopTask", {
          cluster: config.cluster,
          task,
          reason: "Stopped by @bunnery/jobs: its summon attempt was lost",
        });
      }
    },
  };
}

/** What `DescribeClusters` answers. */
interface DescribeClustersAnswer {
  /** The clusters found. */
  clusters?: {
    /** `ACTIVE`, `PROVISIONING`, `DEPROVISIONING`, `FAILED` or `INACTIVE`. */
    status?: string;
  }[];
}

/** What `DescribeTaskDefinition` answers. */
interface DescribeTaskDefinitionAnswer {
  /** The task definition. */
  taskDefinition?: {
    /** Its containers. */
    containerDefinitions?: {
      /** The container's name. */
      name?: string;
      /** Its entry point. */
      entryPoint?: string[];
    }[];
  };
}

/** The preflight: the credentials, the cluster and the task definition, starting nothing. */
async function ecsValidate(
  config: EcsRunTaskConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  let clusters;
  try {
    clusters = await ecs(config, ctx, "DescribeClusters", {
      clusters: [config.cluster],
    });
  } catch (error) {
    if (error instanceof ProviderError && error.kind === "auth") {
      return [{ id: "credentials", status: "fail", detail: error.message }];
    }
    throw error;
  }
  if (!clusters.response.ok) {
    const error = awsError("ECS", clusters.response, clusters.body);
    if (error.kind === "auth")
      return [{ id: "credentials", status: "fail", detail: error.message }];
    throw error;
  }
  const checks: ProviderCheck[] = [{ id: "credentials", status: "pass" }];
  const cluster = (clusters.body as DescribeClustersAnswer | undefined)
    ?.clusters?.[0];
  checks.push(
    cluster?.status === "ACTIVE"
      ? { id: "cluster", status: "pass", detail: config.cluster }
      : {
          id: "cluster",
          status: "fail",
          detail:
            cluster === undefined
              ? `no cluster ${config.cluster} in ${config.region}`
              : `cluster ${config.cluster} is ${cluster.status ?? "not active"}`,
        },
  );
  const definition = await ecs(config, ctx, "DescribeTaskDefinition", {
    taskDefinition: config.taskDefinition,
  });
  if (!definition.response.ok) {
    checks.push({
      id: "task-definition",
      status: "fail",
      detail: awsError("ECS", definition.response, definition.body).message,
    });
    return checks;
  }
  const container = (
    definition.body as DescribeTaskDefinitionAnswer | undefined
  )?.taskDefinition?.containerDefinitions?.find(
    (one) => one.name === config.container,
  );
  if (container === undefined) {
    checks.push({
      id: "task-definition",
      status: "fail",
      detail: `${config.taskDefinition} has no container ${config.container}`,
    });
  } else if (
    container.entryPoint === undefined ||
    container.entryPoint.length === 0
  ) {
    checks.push({
      id: "task-definition",
      status: "warn",
      detail: `container ${config.container} has no entryPoint: the summon arguments replace its command, so the entryPoint must start the worker`,
    });
  } else {
    checks.push({
      id: "task-definition",
      status: "pass",
      detail: config.taskDefinition,
    });
  }
  return checks;
}

/**
 * A compute provider that starts an ECS task per summoned unit, through
 * `RunTask`: on Fargate (the default), Fargate Spot, or a capacity provider
 * of the cluster (EC2, ECS Managed Instances).
 *
 * ```ts
 * import { ecsRunTask } from "@bunnery/jobs/providers/aws";
 *
 * const jobs = new BunJobs({
 *   driver: { type: "sql", url: process.env.DATABASE_URL! },
 *   summon: {
 *     emails: {
 *       summoner: ecsRunTask({
 *         region: "eu-west-1",
 *         cluster: "jobs",
 *         taskDefinition: "jobs-worker:3",
 *         container: "worker",
 *         subnets: ["subnet-0abc"],
 *         securityGroups: ["sg-0abc"],
 *       }),
 *     },
 *   },
 * });
 * ```
 *
 * - **The container's `entryPoint` starts the worker**: the summon arguments
 *   become its `command` (`containerOverrides[].command`), and the policy's
 *   `env` its environment.
 * - **RunTask's `clientToken` is the dedupe key**, remembered by ECS for up to
 *   a day per cluster. ECS answers a repeat by the tasks the first call
 *   started, with nothing to say it is one, so a retry from this process is
 *   `deduped` and one from another process reads as `started`, starting
 *   nothing.
 * - **A 200 that started no task is `unavailable`**, with ECS's reason
 *   (`RESOURCE:MEMORY`): Fargate had no capacity.
 * - **The overrides must fit RunTask's 8,192 characters**; a call over it is
 *   refused as `misconfigured`, never cut.
 * - **Isolation is declared from the capacity**: Fargate gives each task its
 *   own kernel ("microvm"), and any other capacity a container on a shared
 *   instance. Neither is per job, and egress is "open": the security groups
 *   are not checked.
 */
export const ecsRunTask: ComputeProvider<
  EcsRunTaskOptions,
  EcsRunTaskConfig,
  true
> = defineComputeProvider<EcsRunTaskConfig, EcsRunTaskOptions>({
  name: "@bunnery/jobs:ecs",
  version: "0.1.0",
  kind: "ecs",
  displayName: "AWS ECS tasks",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#aws-ecs-tasks-ecsruntask",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: ecsRunTaskSchema,
  secrets: [
    "credentials.secretAccessKey",
    "credentials.sessionToken",
    "credentials.assumeRole.credentials.secretAccessKey",
    "credentials.assumeRole.credentials.sessionToken",
  ],
  describe: (config) => ({
    region: config.region,
    cluster: config.cluster,
    taskDefinition: config.taskDefinition,
    container: config.container,
    capacity: config.capacity,
    signing: credentialsFact(config.credentials),
  }),
  validate: ecsValidate,
  summon: (config) => ecsFacet(config),
});
