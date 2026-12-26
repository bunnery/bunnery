import type { AwsCredentials } from "../../../lib/provider/auth/index";
import type {
  FakePlatform,
  FakePlatformState,
  FakeUnit,
} from "../../../lib/provider/testing/index";
import { signAwsRequest } from "../../../lib/provider/auth/index";
import { fakePlatform } from "../../../lib/provider/testing/index";

/**
 * A fake of the ECS JSON 1.1 API, for `ecsRunTask`: `RunTask`,
 * `DescribeTasks`, `StopTask`, `DescribeClusters` and
 * `DescribeTaskDefinition`, each failure rendered as ECS renders it (a 400
 * with `__type`, a 500 `ServerException`). Every request's SigV4 signature
 * is checked by signing it again with the same credentials and time: a
 * request signed wrongly answers 400 `InvalidSignatureException`.
 *
 * It follows AWS's documentation, not a live call: a `clientToken` seen
 * before with the same parameters answers the tasks it started, and with
 * other parameters a `ConflictException` whose `resourceIds` name them.
 */

/** The credentials the fake accepts. Test values, not a key. */
export const FAKE_CREDENTIALS: AwsCredentials = {
  accessKeyId: "AKIDFAKEECS",
  secretAccessKey: "fake-ecs-secret-not-a-real-key",
};

/** The region it signs for. */
export const FAKE_REGION = "eu-west-1";

/** The cluster it knows. */
export const FAKE_CLUSTER = "jobs";

/** The task definition it knows, and its worker container. */
export const FAKE_TASK_DEFINITION = "jobs-worker:3";

/** The worker container of {@link FAKE_TASK_DEFINITION}. */
export const FAKE_CONTAINER = "worker";

/** The JSON 1.1 target prefix. */
const TARGET = "AmazonEC2ContainerServiceV20141113.";

/** An ECS error answer. */
function ecsError(
  status: number,
  type: string,
  extra: Record<string, unknown> = {},
): Response {
  return Response.json(
    { __type: type, message: `fake ECS: ${type}`, ...extra },
    { status, headers: { "content-type": "application/x-amz-json-1.1" } },
  );
}

/** An ECS answer. */
function ecsOk(body: unknown): Response {
  return Response.json(body, {
    headers: { "content-type": "application/x-amz-json-1.1" },
  });
}

/** `x-amz-date`'s `YYYYMMDDTHHMMSSZ` as epoch ms. */
function amzTime(value: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  return m === null
    ? Number.NaN
    : Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
}

/**
 * Whether the request carries a valid signature for the fake's credentials,
 * region and service `ecs`: signed again over the headers it says it signed.
 */
async function signedRightly(request: Request, body: string): Promise<boolean> {
  const authorization = request.headers.get("authorization") ?? "";
  const signed = /SignedHeaders=([^,]+)/.exec(authorization)?.[1]?.split(";");
  const when = amzTime(request.headers.get("x-amz-date") ?? "");
  if (signed === undefined || Number.isNaN(when)) return false;
  const headers = new Headers();
  for (const name of signed) {
    if (name === "x-amz-date") continue;
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const again = await signAwsRequest(
    new Request(request.url, { method: request.method, headers, body }),
    {
      credentials: FAKE_CREDENTIALS,
      region: FAKE_REGION,
      service: "ecs",
      now: when,
    },
  );
  return again.headers.get("authorization") === authorization;
}

/** ECS's task states, from the fake's. */
const STATES: Record<FakeUnit["state"], string> = {
  pending: "PROVISIONING",
  running: "RUNNING",
  exited: "STOPPED",
};

/** What `RunTask` takes, as far as the fake reads it. */
interface RunTaskBody {
  /** The cluster. */
  cluster?: string;
  /** The task definition. */
  taskDefinition?: string;
  /** How many tasks, 1 to 10. */
  count?: number;
  /** The idempotency token. */
  clientToken?: string;
  /** `FARGATE`, when not a capacity provider strategy. */
  launchType?: string;
  /** The capacity provider strategy, for Spot or EC2 capacity. */
  capacityProviderStrategy?: { capacityProvider?: string }[];
  /** Who started it. */
  startedBy?: string;
  /** The task's network. */
  networkConfiguration?: {
    /** The awsvpc settings. */
    awsvpcConfiguration?: {
      /** Its subnets. */
      subnets?: string[];
      /** Its security groups. */
      securityGroups?: string[];
      /** `ENABLED` or `DISABLED`. */
      assignPublicIp?: string;
    };
  };
  /** The overrides. */
  overrides?: {
    /** One per container. */
    containerOverrides?: {
      /** The container's name. */
      name?: string;
      /** Its command, after its entryPoint. */
      command?: readonly string[];
      /** Its environment. */
      environment?: { name: string; value: string }[];
    }[];
  };
}

/** What the fake saw, for a test's own assertions. */
export interface FakeEcs {
  /** The fake, for the kit. */
  platform: FakePlatform;
  /** Each `RunTask` body, parsed. */
  runTasks: RunTaskBody[];
}

/** A signature's shape, for a secret the fake does not know: the kit's canary. */
const SIGNATURE_SHAPE = new RegExp(
  `^AWS4-HMAC-SHA256 Credential=${FAKE_CREDENTIALS.accessKeyId}/\\d{8}/${FAKE_REGION}/ecs/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$`,
);

/** Starts the fake on a free port. Close it after the test. */
export async function ecsFake(
  options: {
    /**
     * Whether a signature is checked by signing again, with
     * {@link FAKE_CREDENTIALS}' secret (default), or only its shape: the
     * conformance kit replaces the secret with a canary the fake cannot know.
     */
    verify?: "signature" | "shape";
  } = {},
): Promise<FakeEcs> {
  const verify = options.verify ?? "signature";
  /** Each token's request, to refuse a reuse with other parameters. */
  const bodies = new Map<string, string>();
  const runTasks: RunTaskBody[] = [];
  // A task's ARN is the fake's handle for it: the kit reads the fake's
  // units by the handles the provider answers.
  const arn = (unit: FakeUnit): string => unit.handle;

  const runTask = (text: string, state: FakePlatformState): Response => {
    const body = JSON.parse(text) as RunTaskBody;
    runTasks.push(body);
    const container = body.overrides?.containerOverrides?.[0];
    const token = body.clientToken ?? "";
    if (body.cluster !== FAKE_CLUSTER) {
      return ecsError(400, "ClusterNotFoundException");
    }
    if (
      body.taskDefinition !== FAKE_TASK_DEFINITION ||
      container?.name !== FAKE_CONTAINER ||
      !/^[\x21-\x7E]{1,64}$/.test(token) ||
      !(
        Number.isSafeInteger(body.count) &&
        body.count! >= 1 &&
        body.count! <= 10
      ) ||
      (body.launchType === undefined) ===
        (body.capacityProviderStrategy === undefined) ||
      (body.networkConfiguration?.awsvpcConfiguration?.subnets?.length ?? 0) ===
        0 ||
      JSON.stringify(body.overrides).length > 8_192
    ) {
      return ecsError(400, "InvalidParameterException");
    }
    const earlier = state.recall(token);
    if (earlier !== undefined) {
      return bodies.get(token) === text
        ? ecsOk({
            tasks: earlier.map((unit) => ({ taskArn: arn(unit) })),
            failures: [],
          })
        : ecsError(400, "ConflictException", { resourceIds: earlier.map(arn) });
    }
    bodies.set(token, text);
    const env = Object.fromEntries(
      (container.environment ?? []).map(({ name, value }) => [name, value]),
    );
    const started = Array.from({ length: body.count! }, () =>
      state.start({ argv: container.command ?? [], env, token }),
    );
    return ecsOk({
      tasks: started.map((unit) => ({
        taskArn: arn(unit),
        lastStatus: "PROVISIONING",
      })),
      failures: [],
    });
  };

  const platform = await fakePlatform(
    {
      "POST /": async (request, state) => {
        const text = await request.text();
        if (
          request.headers.get("content-type") !== "application/x-amz-json-1.1"
        ) {
          return ecsError(400, "SerializationException");
        }
        if (
          verify === "signature"
            ? !(await signedRightly(request, text))
            : !SIGNATURE_SHAPE.test(request.headers.get("authorization") ?? "")
        ) {
          return ecsError(400, "InvalidSignatureException");
        }
        const target = request.headers.get("x-amz-target") ?? "";
        if (!target.startsWith(TARGET)) {
          return ecsError(400, "UnknownOperationException");
        }
        const body = JSON.parse(text) as Record<string, unknown>;
        switch (target.slice(TARGET.length)) {
          case "RunTask":
            return runTask(text, state);
          case "DescribeTasks": {
            const tasks = (body.tasks as string[]).flatMap((taskArn) => {
              const unit = state.unit(taskArn);
              return unit === undefined
                ? []
                : [
                    {
                      taskArn,
                      lastStatus: STATES[unit.state],
                      ...(unit.state === "exited"
                        ? {
                            stopCode: "EssentialContainerExited",
                            containers: [{ name: FAKE_CONTAINER, exitCode: 0 }],
                          }
                        : {}),
                    },
                  ];
            });
            return ecsOk({ tasks, failures: [] });
          }
          case "StopTask": {
            return state.stop(body.task as string)
              ? ecsOk({ task: { taskArn: body.task, lastStatus: "STOPPED" } })
              : ecsError(400, "InvalidParameterException");
          }
          case "DescribeClusters":
            return ecsOk({
              clusters: (body.clusters as string[]).includes(FAKE_CLUSTER)
                ? [{ clusterName: FAKE_CLUSTER, status: "ACTIVE" }]
                : [],
              failures: [],
            });
          case "DescribeTaskDefinition":
            return body.taskDefinition === FAKE_TASK_DEFINITION
              ? ecsOk({
                  taskDefinition: {
                    containerDefinitions: [
                      {
                        name: FAKE_CONTAINER,
                        entryPoint: ["bun", "worker.ts"],
                      },
                    ],
                  },
                })
              : ecsError(400, "ClientException");
          default:
            return ecsError(400, "UnknownOperationException");
        }
      },
    },
    {
      limits: { tokenMaxLength: 64 },
      // Each failure the kit injects, as ECS sends it.
      faults: {
        transient: () => ecsError(500, "ServerException"),
        throttled: () => ecsError(400, "ThrottlingException"),
        quota: () => ecsError(400, "LimitExceededException"),
        auth: () => ecsError(400, "UnrecognizedClientException"),
        misconfigured: () => ecsError(400, "ClusterNotFoundException"),
        conflict: () => ecsError(400, "ConflictException"),
        "capacity-200": () =>
          ecsOk({
            tasks: [],
            failures: [
              {
                arn: "arn:aws:ecs:eu-west-1:000000000000:container-instance/x",
                reason: "RESOURCE:MEMORY",
              },
            ],
          }),
      },
    },
  );
  return { platform, runTasks };
}
