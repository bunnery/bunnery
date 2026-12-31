/**
 * The live checks' plan: which sections run, what each one needs, what it
 * would call, and what it may cost. Pure: it reads only the environment
 * record it is given and touches no platform, so the dry run and every
 * refusal are decided here, before anything is built.
 *
 * Nothing here is published: `e2e/` is outside the package's `files`.
 */
import { textRedactor } from "../lib/provider/redact";

/** Every section, in the order a run takes them. */
export const SECTION_IDS = [
  "ecs",
  "lambda",
  "fly",
  "cloud-run",
  "cloud-run-pool",
  "aca",
  "render",
  "ssh",
] as const;

/** One section's id. */
export type SectionId = (typeof SECTION_IDS)[number];

/** The environment as the run sees it: only what was exported for it. */
export type LiveEnv = Readonly<Record<string, string | undefined>>;

/** One setting a section reads. */
export interface Setting {
  /** The environment variable. */
  name: string;
  /** Whether the run refuses the section without it. */
  required: boolean;
  /** A secret: shown only as "set" or "missing", and redacted from every line. */
  secret: boolean;
  /** What it is, for the README and `--help`. */
  about: string;
  /** The value's format, for `--env-template`. */
  format: string;
  /** A value of that format, for `--env-template`; `undefined` for a secret, whose example would be a value to paste. */
  example: string | undefined;
  /**
   * How to get it, in a sentence or two: the console or CLI step, and the
   * permissions it needs. `--help` and `--env-template` print it; the
   * README's "Getting each setting" has every step in full.
   */
  howToGet: string;
  /** For an optional setting, what the run does without it; `undefined` for a required one. */
  unset: string | undefined;
}

/** What a setting's helper takes besides its name and whether it is required or secret. */
interface SettingText {
  /** {@link Setting.about}. */
  about: string;
  /** {@link Setting.format}. */
  format: string;
  /** {@link Setting.example}; left out for a secret. */
  example?: string;
  /** {@link Setting.howToGet}. */
  howToGet: string;
}

/** What an optional setting's helper takes: its text, and what the run does without it. */
interface OptionalSettingText extends SettingText {
  /** {@link Setting.unset}. */
  unset: string;
}

/** A setting from its text. */
function setting(
  name: string,
  required: boolean,
  isSecret: boolean,
  text: SettingText,
  unset: string | undefined,
): Setting {
  return {
    name,
    required,
    secret: isSecret,
    about: text.about,
    format: text.format,
    example: isSecret ? undefined : text.example,
    howToGet: text.howToGet,
    unset,
  };
}

/** One section of the plan. */
export interface Section {
  /** Its id, as `--only` names it. */
  id: SectionId;
  /** What it checks. */
  title: string;
  /** What it reads from the environment. */
  settings: readonly Setting[];
  /** Every call it would make, in order, for the dry run. */
  calls: readonly string[];
  /** The most it may cost, in US dollars: an estimate, rounded up. */
  boundUsd: number;
  /** How the bound was reached. */
  boundBasis: string;
}

/** A required, non-secret setting. */
function needs(name: string, text: SettingText): Setting {
  return setting(name, true, false, text, undefined);
}

/** An optional, non-secret setting. */
function may(name: string, text: OptionalSettingText): Setting {
  return setting(name, false, false, text, text.unset);
}

/** A required secret. */
function secret(name: string, text: SettingText): Setting {
  return setting(name, true, true, text, undefined);
}

/** An optional secret. */
function maySecret(name: string, text: OptionalSettingText): Setting {
  return setting(name, false, true, text, text.unset);
}

/** The driver every section's workers reach. Read by the whole run. */
export const DRIVER_SETTING: Setting = secret("LIVE_DRIVER_URL", {
  about:
    "the driver database for this run, reachable from the cloud over TLS: postgres:// with sslmode=require (or verify-ca, verify-full), or rediss://",
  format:
    "a URL, postgres://… with sslmode=require (or verify-ca, verify-full), or rediss://…",
  howToGet:
    "Create a small managed Postgres or Redis that the internet can reach over TLS and copy its connection URL. Put the same URL in each unit's own environment too (the task definition, function, Machines, job, pool, service or host): the summon never carries it.",
});

/** The AWS settings ECS and Lambda share. */
const AWS_CREDENTIALS: readonly Setting[] = [
  secret("AWS_ACCESS_KEY_ID", {
    about: "the access key id of the run's IAM principal",
    format:
      "an access key id: AKIA... for an IAM user, ASIA... for temporary credentials",
    howToGet:
      "IAM console, Users, Create user (no console access), attach the README's ecs or lambda policy, then Security credentials, Create access key (or aws iam create-access-key --user-name bunnery-live).",
  }),
  secret("AWS_SECRET_ACCESS_KEY", {
    about: "its secret access key",
    format: "the secret access key that came with the key id (40 characters)",
    howToGet:
      "Shown once, beside the access key id, when the key is created; AWS cannot show it again, so make a new key if it is lost.",
  }),
  maySecret("AWS_SESSION_TOKEN", {
    about: "a session token, for temporary credentials",
    format: "a session token",
    howToGet:
      "Only for temporary credentials, which aws sts get-session-token or aws sts assume-role prints with their key pair. Leave it blank for an IAM user's own key.",
    unset: "the key pair is used on its own, as an IAM user's long-term key",
  }),
  needs("AWS_REGION", {
    about: "the region, e.g. eu-west-1",
    format: "an AWS region code",
    example: "eu-west-1",
    howToGet:
      "The region that holds the cluster or the function (the console's region menu).",
  }),
];

/** The Google settings both Cloud Run sections share. */
const GOOGLE_SETTINGS: readonly Setting[] = [
  needs("GOOGLE_APPLICATION_CREDENTIALS", {
    about:
      "the path of a service-account key file (the path is read, never printed with the file's contents)",
    format: "the absolute path of a service-account key file (JSON)",
    example: "/home/me/.config/bunnery-live/gcp-key.json",
    howToGet:
      "gcloud iam service-accounts create bunnery-live, grant it the README's cloud-run (or cloud-run-pool) role on the job or pool, then gcloud iam service-accounts keys create <file> --iam-account <its email>. Keep the file outside the repository.",
  }),
  needs("LIVE_GCP_PROJECT", {
    about: "the Google Cloud project id",
    format: "a project id",
    example: "my-live-project",
    howToGet:
      "The project that holds the job or the pool (gcloud config get project).",
  }),
  needs("LIVE_GCP_REGION", {
    about: "the region, e.g. europe-west1",
    format: "a Cloud Run region",
    example: "europe-west1",
    howToGet:
      "The region the job or the pool was deployed in (gcloud run jobs list, or gcloud run worker-pools list).",
  }),
];

/** The worker every summoned unit runs, named in each section's calls. */
const WORKER = "e2e/worker.ts";

/** Every section, as `SECTION_IDS` orders them. */
export const SECTIONS: readonly Section[] = [
  {
    id: "ecs",
    title: "ECS RunTask (ecsRunTask)",
    settings: [
      ...AWS_CREDENTIALS,
      may("LIVE_AWS_ROLE_ARN", {
        about: "a second role to assume, for the assumeRole path",
        format: "an IAM role ARN",
        example: "arn:aws:iam::<account-id>:role/bunnery-live-assumed",
        howToGet:
          "IAM console, Roles, Create role, with a trust policy that lets the run's user call sts:AssumeRole and the README's ecs policy attached; the user's own policy also allows sts:AssumeRole on this ARN.",
        unset: "the summon through an assumed role is skipped",
      }),
      needs("LIVE_ECS_CLUSTER", {
        about: "the cluster, with FARGATE and FARGATE_SPOT",
        format: "a cluster name or ARN",
        example: "bunnery-live",
        howToGet:
          "aws ecs create-cluster --cluster-name bunnery-live --capacity-providers FARGATE FARGATE_SPOT (or the ECS console, Clusters, Create cluster, AWS Fargate).",
      }),
      needs("LIVE_ECS_TASK_DEFINITION", {
        about: `the task definition (family:revision), whose container "worker" has an entryPoint running bun ${WORKER}`,
        format: "family:revision",
        example: "bunnery-live-worker:1",
        howToGet:
          "aws ecs register-task-definition with a Fargate task (0.25 vCPU, 0.5 GB) whose container named worker runs the worker image, with LIVE_DRIVER_URL in its environment and an execution role that may pull the image and write its logs.",
      }),
      needs("LIVE_ECS_SUBNET", {
        about: "a subnet with outbound access to the driver",
        format: "a subnet id",
        example: "subnet-0abc1234def567890",
        howToGet:
          "A public subnet of the cluster's VPC, with a route to an internet gateway (VPC console, Subnets): the task gets a public IP to reach the driver.",
      }),
      needs("LIVE_ECS_SECURITY_GROUP", {
        about: "a security group for the task",
        format: "a security group id",
        example: "sg-0abc1234def567890",
        howToGet:
          "A security group in the same VPC that allows outbound traffic to the driver's port and needs no inbound rule (aws ec2 create-security-group).",
      }),
    ],
    calls: [
      "validate(): DescribeClusters and DescribeTaskDefinition",
      "validate() of a cluster that does not exist (read only): the error it reports",
      "3 single summons on FARGATE: RunTask each, then waiting on the driver until the job is done (time to first claim)",
      "1 summon on FARGATE_SPOT",
      "1 summon with the credentials of LIVE_AWS_ROLE_ARN, when it is set (sts:AssumeRole first)",
      "a shared unit: one group of two queues, count 2 (one RunTask for 2 tasks)",
      "cancel(): RunTask, then StopTask at once, then DescribeTasks for the state it leaves",
      "at the end: DescribeTasks for every task the run started, StopTask for any still pending or running",
    ],
    boundUsd: 0.05,
    boundBasis:
      "about 12 tasks of 0.25 vCPU and 0.5 GB for up to 3 minutes each, at Fargate's per-second rates (1-minute minimum)",
  },
  {
    id: "lambda",
    title: "Lambda Invoke (lambdaInvoke)",
    settings: [
      ...AWS_CREDENTIALS,
      needs("LIVE_LAMBDA_FUNCTION", {
        about:
          "the function's name: a container image whose handler reads the summon from the invoke payload",
        format: "a function name",
        example: "bunnery-live-worker",
        howToGet:
          "Create a container-image function (Lambda console, Create function, Container image) whose handler reads its summon from the invoke payload, with 512 MB, a 5-minute timeout, LIVE_DRIVER_URL in its environment, and asynchronous retries set to 0.",
      }),
      needs("LIVE_LAMBDA_ARN", {
        about: "the same function's ARN",
        format: "a function ARN",
        example:
          "arn:aws:lambda:eu-west-1:<account-id>:function:bunnery-live-worker",
        howToGet:
          "The same function's ARN, from its console page or aws lambda get-function --function-name bunnery-live-worker --query Configuration.FunctionArn.",
      }),
      needs("LIVE_LAMBDA_ALIAS", {
        about: "an alias of it, e.g. live",
        format: "an alias name",
        example: "live",
        howToGet:
          "aws lambda publish-version --function-name bunnery-live-worker, then aws lambda create-alias --function-name bunnery-live-worker --name live --function-version 1 (the version it printed).",
      }),
    ],
    calls: [
      "validate(): GetFunctionConfiguration and GetFunctionEventInvokeConfig",
      "validate() of a function that does not exist (read only): the error it reports",
      "3 summons by name, 3 by ARN and 1 by the alias: Invoke (asynchronous) each, then waiting on the driver until the job is done",
      "a shared unit: one group of two queues in one invocation",
      "at the end: nothing to stop (an invocation ends with its worker)",
    ],
    boundUsd: 0.02,
    boundBasis:
      "about 10 invocations of 512 MB for up to 2 minutes each, inside the free tier for most accounts",
  },
  {
    id: "fly",
    title: "Fly Machines (flyMachines)",
    settings: [
      secret("FLY_API_TOKEN", {
        about: "a deploy token for the app (fly tokens deploy)",
        format: "a Fly deploy token (it starts with FlyV1)",
        howToGet:
          "fly tokens create deploy -a bunnery-live -x 24h -n bunnery-live: a deploy token reaches that one app only. Revoke it after the run with fly tokens revoke.",
      }),
      needs("LIVE_FLY_APP", {
        about: "the app",
        format: "an app name",
        example: "bunnery-live",
        howToGet:
          "fly apps create bunnery-live: an app of its own for the run, so the deploy token reaches nothing else.",
      }),
      needs("LIVE_FLY_REGION", {
        about: "the region for created Machines, e.g. ams",
        format: "a Fly region code",
        example: "ams",
        howToGet:
          "Any region fly platform regions lists; the Machines create mode makes are placed there.",
      }),
      needs("LIVE_FLY_MACHINES", {
        about:
          "two stopped Machine ids of the app, comma-separated; create mode uses the first one's image",
        format: "two Machine ids, comma-separated",
        example: "148e1234a56789,2865ab12cd3456",
        howToGet:
          "fly secrets set for LIVE_DRIVER_URL on the app, then fly machine create <worker image> -a bunnery-live --vm-memory 256 twice (it creates them stopped); fly machine list -a bunnery-live shows their ids.",
      }),
    ],
    calls: [
      "validate() in wake mode: GET each named Machine",
      "3 summons in wake mode: lease and start a named Machine each, then waiting on the driver until the job is done",
      "GET the first named Machine, for its image (create mode)",
      "validate() in create mode, then 3 summons: create a Machine each (auto_destroy), then waiting on the driver",
      "a shared unit in create mode: one group of two queues",
      "cancel() in create mode: create, then stop at once, then GET for the state it leaves",
      "at the end: GET every Machine the run started, stop any still running",
    ],
    boundUsd: 0.02,
    boundBasis:
      "about 10 Machine runs of shared-cpu-1x with 256 MB for up to 3 minutes each, at Fly's per-second rates",
  },
  {
    id: "cloud-run",
    title: "Cloud Run jobs (cloudRunJob)",
    settings: [
      ...GOOGLE_SETTINGS,
      needs("LIVE_CLOUD_RUN_JOB", {
        about: `the job, whose container "worker" runs bun ${WORKER}`,
        format: "a job name",
        example: "bunnery-live-worker",
        howToGet:
          "gcloud run jobs create bunnery-live-worker --region <region> --max-retries 0 --task-timeout 10m --container worker --image <worker image>, with LIVE_DRIVER_URL from --set-secrets (or --set-env-vars).",
      }),
    ],
    calls: [
      "validate(): the token, then GET the job",
      "validate() of a job that does not exist (read only): the error it reports",
      "3 summons: jobs.run with overrides each, then waiting on the driver until the job is done",
      "a shared unit: one group of two queues, count 2 (one execution of 2 tasks)",
      "cancel(): jobs.run, then executions.cancel at once, then GET the execution",
      "at the end: GET every execution the run started, cancel any still running",
    ],
    boundUsd: 0.05,
    boundBasis:
      "about 10 tasks of 1 vCPU and 512 MiB for up to 3 minutes each, billed per second (an estimate: check the pricing page)",
  },
  {
    id: "cloud-run-pool",
    title: "Cloud Run worker pools (cloudRunWorkerPool)",
    settings: [
      ...GOOGLE_SETTINGS,
      needs("LIVE_CLOUD_RUN_POOL", {
        about:
          "the worker pool, deployed at 0 instances with the static arguments the dry run prints",
        format: "a worker pool name",
        example: "bunnery-live-pool",
        howToGet:
          "Deploy it with manual scaling and its container's args set to the static arguments bun e2e/live.ts --dry-run --only cloud-run-pool prints (gcloud run worker-pools deploy), then scale it to 0 instances.",
      }),
    ],
    calls: [
      "validate(): the token, then GET the pool",
      "validate() of a pool that does not exist (read only): the error it reports",
      "1 summon from 0: PATCH the pool's instance count to 1, then waiting on the driver until the job is done",
      "at the end, whatever happened: PATCH the count back to 0, then GET the pool for its count",
    ],
    boundUsd: 0.05,
    boundBasis:
      "about 2 instances of 1 vCPU and 512 MiB for up to 10 minutes in all (an estimate: check the pricing page)",
  },
  {
    id: "aca",
    title: "Container Apps jobs (acaJob)",
    settings: [
      needs("AZURE_TENANT_ID", {
        about: "the service principal's tenant",
        format: "a tenant id (a GUID)",
        example: "11111111-2222-3333-4444-55555555aaaa",
        howToGet:
          "Printed as tenant by az ad sp create-for-rbac (the README's aca steps), or az account show --query tenantId.",
      }),
      needs("AZURE_CLIENT_ID", {
        about: "the service principal's client id",
        format: "an application (client) id (a GUID)",
        example: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeee0001",
        howToGet:
          'Printed as appId by az ad sp create-for-rbac --name bunnery-live --role "Container Apps Jobs Operator" --scopes <the job\'s resource id>.',
      }),
      secret("AZURE_CLIENT_SECRET", {
        about: "its client secret",
        format: "the service principal's client secret",
        howToGet:
          "Printed as password by az ad sp create-for-rbac, once; az ad sp credential reset --id <appId> makes a new one.",
      }),
      needs("LIVE_AZURE_SUBSCRIPTION", {
        about: "the subscription id",
        format: "a subscription id (a GUID)",
        example: "00000000-1111-2222-3333-44444444abcd",
        howToGet:
          "az account show --query id, or the portal's Subscriptions page.",
      }),
      needs("LIVE_AZURE_RESOURCE_GROUP", {
        about: "the resource group",
        format: "a resource group name",
        example: "bunnery-live",
        howToGet:
          "az group create --name bunnery-live --location westeurope: a group of its own, so the run's role reaches nothing else.",
      }),
      needs("LIVE_ACA_JOB", {
        about: `the job, with a manual trigger, whose container "worker" runs bun ${WORKER}`,
        format: "a Container Apps job name",
        example: "bunnery-live-worker",
        howToGet:
          "az containerapp job create --name bunnery-live-worker --resource-group bunnery-live --environment <environment> --trigger-type Manual --replica-timeout 600 --replica-retry-limit 0 --container-name worker --image <worker image>, with LIVE_DRIVER_URL as a secret.",
      }),
    ],
    calls: [
      "validate(): the token, then GET the job",
      "validate() of a job that does not exist (read only): the error it reports",
      "3 summons: start with the job's template each, then waiting on the driver until the job is done",
      "a shared unit: one group of two queues, count 2 (parallelism 2)",
      "cancel(): start, then stop at once, then GET the execution",
      "at the end: GET every execution the run started, stop any still running",
    ],
    boundUsd: 0.02,
    boundBasis:
      "about 10 replicas of 0.25 vCPU and 0.5 GiB for up to 3 minutes each, inside the monthly free grant for most subscriptions (an estimate)",
  },
  {
    id: "render",
    title: "Render one-off jobs (renderJob)",
    settings: [
      secret("RENDER_API_KEY", {
        about: "an API key for the workspace",
        format: "a Render API key (it starts with rnd_)",
        howToGet:
          "Account Settings, API Keys, Create API key: choose the run's workspace and give Services Read & write (which covers one-off jobs); the key is shown once. Delete it after the run.",
      }),
      needs("LIVE_RENDER_SERVICE", {
        about: `the base service (srv-…), built from a repository holding worker.ts (a copy of ${WORKER}), with LIVE_DRIVER_URL in its environment`,
        format: "a service id",
        example: "srv-abc123def456ghi789",
        howToGet:
          "New, Background Worker, from a repository holding worker.ts and @bunnery/jobs (the README's Dockerfile), with LIVE_DRIVER_URL in its environment; the id is in the service's URL and settings.",
      }),
      may("LIVE_RENDER_PLAN", {
        about: "a plan other than the service's",
        format: "a Render instance type",
        example: "standard",
        howToGet:
          "Any instance type other than the service's own, from Render's pricing page.",
        unset: "the extra summon on another instance type is skipped",
      }),
    ],
    calls: [
      "validate(): GET the service",
      "validate() of a service that does not exist (read only): the error it reports",
      "3 summons: POST a job each (start command bun worker.ts), then waiting on the driver until the job is done",
      "1 summon on LIVE_RENDER_PLAN, when it is set",
      "a shared unit: one group of two queues",
      "cancel(): POST a job, then cancel it at once, then GET the job",
      "at the end: GET every job the run started, cancel any still running",
    ],
    boundUsd: 0.02,
    boundBasis:
      "about 6 jobs on the service's plan for up to 3 minutes each, billed by the second (an estimate: check the pricing page)",
  },
  {
    id: "ssh",
    title: "SSH with systemd-run (sshSystemdRun)",
    settings: [
      needs("LIVE_SSH_KEY_FILE", {
        about:
          "the private key's path (passed to ssh; this script never reads it)",
        format: "the absolute path of a private key file",
        example: "/home/me/.ssh/bunnery-live",
        howToGet:
          "ssh-keygen -t ed25519 -f ~/.ssh/bunnery-live -C bunnery-live (no passphrase, or one loaded into ssh-agent), then add the .pub line to the host user's ~/.ssh/authorized_keys.",
      }),
      needs("LIVE_SSH_HOST", {
        about: "the host, which you control",
        format: "a host name or IP address",
        example: "203.0.113.10",
        howToGet:
          "A Linux host with systemd that you control, reachable from where the run starts.",
      }),
      may("LIVE_SSH_PORT", {
        about: "its port",
        format: "a TCP port",
        example: "22",
        howToGet: "The port the host's sshd listens on.",
        unset: "port 22",
      }),
      needs("LIVE_SSH_USER", {
        about: "the login user, with lingering on",
        format: "a user name on the host",
        example: "bunnery",
        howToGet:
          "A user of its own on the host (sudo useradd -m bunnery), with lingering on: sudo loginctl enable-linger bunnery.",
      }),
      needs("LIVE_SSH_HOST_KEY", {
        about:
          "the host's public key without its host name (type and base64), from a channel you trust",
        format: "a public key without the host name: <type> <base64>",
        example:
          "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleNotARealHostKeyExampleExample",
        howToGet:
          "On the host itself, or over a channel you trust: cat /etc/ssh/ssh_host_ed25519_key.pub | cut -d' ' -f1,2. ssh-keyscan -t ed25519 <host> | cut -d' ' -f2- gives the same line, but only trust it over a network you trust.",
      }),
      needs("LIVE_SSH_BUN", {
        about: "Bun's absolute path on the host",
        format: "an absolute path on the host",
        example: "/home/bunnery/.bun/bin/bun",
        howToGet:
          "Install Bun as that user (curl -fsSL https://bun.sh/install | bash), then command -v bun prints the path.",
      }),
      needs("LIVE_SSH_ENTRY", {
        about: `the worker file's absolute path on the host (a copy of ${WORKER})`,
        format: "an absolute path on the host",
        example: "/home/bunnery/live/worker.ts",
        howToGet:
          "Copy worker.ts into a folder on the host, run bun add @bunnery/jobs there, and give the unit LIVE_DRIVER_URL (for example with systemctl --user set-environment).",
      }),
    ],
    calls: [
      "validate(): ssh with the pinned host key, systemd-run --version, lingering, Bun's and the entry's paths",
      "validate() with an entry file that does not exist (read only): the error it reports",
      "3 summons: systemd-run --user each, then waiting on the driver until the job is done",
      "a shared unit: one group of two queues",
      "cancel(): systemd-run, then systemctl --user stop at once, then its state",
      "at the end: the state of every unit the run started, systemctl --user stop for any still running",
    ],
    boundUsd: 0,
    boundBasis: "nothing beyond the host you already have",
  },
];

/** What the command line asked for. */
export interface LiveArgs {
  /** The sections named by `--only`, or `undefined` for every configured one. */
  only: readonly SectionId[] | undefined;
  /** Print the plan, call nothing. */
  dryRun: boolean;
  /** The most the plan may cost, in US dollars. */
  budgetUsd: number;
  /** Print the usage and the settings, call nothing. */
  help: boolean;
  /** Print a commented shell template of the settings (only `--only`'s sections, when given), call nothing. */
  envTemplate: boolean;
}

/** The command line could not be read: the run refuses, with exit code 2. */
export class LiveUsageError extends Error {
  override readonly name = "LiveUsageError";
}

/** The default `--budget`, in US dollars. */
export const DEFAULT_BUDGET_USD = 1;

/** Whether `value` names a section. */
export function isSectionId(value: string): value is SectionId {
  return SECTION_IDS.some((id) => id === value);
}

/** Reads `--only`'s comma-separated list. */
function parseOnly(value: string): SectionId[] {
  const names = value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  if (names.length === 0) {
    throw new LiveUsageError("--only needs at least one section");
  }
  const sections: SectionId[] = [];
  for (const name of names) {
    if (!isSectionId(name)) {
      throw new LiveUsageError(
        `--only: unknown section "${name}" (one of ${SECTION_IDS.join(", ")})`,
      );
    }
    if (!sections.includes(name)) {
      sections.push(name);
    }
  }
  return sections;
}

/** Reads `--budget`'s amount, in US dollars. */
function parseBudget(value: string): number {
  const amount = Number(value);
  if (value.trim() === "" || !Number.isFinite(amount) || amount < 0) {
    throw new LiveUsageError(
      `--budget must be an amount in US dollars, 0 or more (got "${value}")`,
    );
  }
  return amount;
}

/** Reads the command line. Throws a {@link LiveUsageError} on anything it does not know. */
export function parseArgs(argv: readonly string[]): LiveArgs {
  let only: SectionId[] | undefined;
  let dryRun = false;
  let budgetUsd = DEFAULT_BUDGET_USD;
  let help = false;
  let envTemplate = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const [flag, inline] =
      arg.startsWith("--") && arg.includes("=")
        ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]
        : [arg, undefined];
    const value = (): string => {
      if (inline !== undefined) {
        return inline;
      }
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new LiveUsageError(`${flag} needs a value`);
      }
      index++;
      return next;
    };
    switch (flag) {
      case "--only":
        only = parseOnly(value());
        break;
      case "--budget":
        budgetUsd = parseBudget(value());
        break;
      case "--dry-run":
        dryRun = true;
        break;
      case "--help":
      case "-h":
        help = true;
        break;
      case "--env-template":
        envTemplate = true;
        break;
      default:
        throw new LiveUsageError(`unknown argument "${arg}" (see --help)`);
    }
  }
  return { only, dryRun, budgetUsd, help, envTemplate };
}

/** One section, as the environment configures it. */
export interface SectionPlan {
  /** The section. */
  section: Section;
  /** Its required settings that are not set. */
  missing: readonly string[];
  /** Whether `--only` named it, or (without `--only`) it is configured. */
  selected: boolean;
}

/** The whole run, decided before anything is called. */
export interface LivePlan {
  /** Every section, configured or not. */
  sections: readonly SectionPlan[];
  /** The sections that run. */
  running: readonly SectionPlan[];
  /** The bound of the sections that run, in US dollars. */
  boundUsd: number;
  /** Why the run refuses, or an empty list when it may go ahead. */
  refusals: readonly string[];
}

/** Whether `name` is set to something other than blanks. */
export function isSet(env: LiveEnv, name: string): boolean {
  const value = env[name];
  return value !== undefined && value.trim() !== "";
}

/** The driver URL's refusal, or `undefined` when it is one the run takes. */
export function driverProblem(url: string | undefined): string | undefined {
  if (url === undefined || url.trim() === "") {
    return `${DRIVER_SETTING.name} is not set: ${DRIVER_SETTING.about}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return `${DRIVER_SETTING.name} is not a URL`;
  }
  if (parsed.protocol === "rediss:") {
    return undefined;
  }
  if (parsed.protocol === "postgres:" || parsed.protocol === "postgresql:") {
    const mode = parsed.searchParams.get("sslmode");
    return mode === "require" || mode === "verify-ca" || mode === "verify-full"
      ? undefined
      : `${DRIVER_SETTING.name} must ask for TLS: add sslmode=require (or verify-ca, verify-full)`;
  }
  return `${DRIVER_SETTING.name} must be postgres:// (with sslmode=require) or rediss://, since the cloud reaches it over the internet`;
}

/** The run's plan: what runs, what it may cost, and why it refuses, if it does. */
export function planRun(
  args: LiveArgs,
  env: LiveEnv,
  options: {
    /** Whether Bun was started with `--no-env-file`. */
    noEnvFile: boolean;
  },
): LivePlan {
  const sections = SECTIONS.map((section): SectionPlan => {
    const missing = section.settings
      .filter((setting) => setting.required && !isSet(env, setting.name))
      .map((setting) => setting.name);
    const selected =
      args.only === undefined
        ? missing.length === 0
        : args.only.includes(section.id);
    return { section, missing, selected };
  });
  const running = sections.filter((plan) => plan.selected);
  const boundUsd = running.reduce(
    (sum, plan) => sum + plan.section.boundUsd,
    0,
  );
  const refusals: string[] = [];
  for (const plan of running) {
    if (plan.missing.length > 0) {
      refusals.push(
        `${plan.section.id} is not configured: set ${plan.missing.join(", ")}`,
      );
    }
  }
  if (running.length === 0) {
    refusals.push(
      "no section is configured: set a section's settings (see --help), or name one with --only to see what it needs",
    );
  }
  if (boundUsd > args.budgetUsd) {
    refusals.push(
      `the plan may cost up to ${usd(boundUsd)}, over --budget ${usd(args.budgetUsd)}`,
    );
  }
  if (!args.dryRun) {
    const problem = driverProblem(env[DRIVER_SETTING.name]);
    if (problem !== undefined) {
      refusals.push(problem);
    }
    if (!options.noEnvFile) {
      refusals.push(
        "run it as `bun --no-env-file e2e/live.ts`, so that no .env file can supply a credential; only what you export for this run is read",
      );
    }
  }
  return { sections, running, boundUsd, refusals };
}

/** An amount in US dollars, to the cent. */
export function usd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/** Every secret setting's name, the driver's included. */
export function secretNames(): string[] {
  return [
    DRIVER_SETTING.name,
    ...new Set(
      SECTIONS.flatMap((section) =>
        section.settings
          .filter((setting) => setting.secret)
          .map((setting) => setting.name),
      ),
    ),
  ];
}

/** An AWS ARN's account id, and a bare 12-digit account id. */
const ACCOUNT_IN_ARN = /(arn:aws[a-z-]*:[a-z0-9-]*:[a-z0-9-]*:)\d{12}(?=:)/g;
const BARE_ACCOUNT = /\b\d{12}\b/g;

/**
 * The run's redactor: every secret setting's value (in each encoded form),
 * the package's credential patterns (a bearer token, a JWT, a URL's
 * userinfo, a signature), and AWS account ids, in ARNs and alone.
 */
export function liveRedactor(env: LiveEnv): (text: string) => string {
  const values = secretNames()
    .map((name) => env[name])
    .filter((value): value is string => value !== undefined);
  const redact = textRedactor(values);
  return (text) =>
    redact(text)
      .replace(ACCOUNT_IN_ARN, "$1[account]")
      .replace(BARE_ACCOUNT, "[account]");
}

/** How a setting is shown: a secret only as set or missing, anything else as its value. */
function shown(env: LiveEnv, setting: Setting): string {
  if (!isSet(env, setting.name)) {
    return `${setting.name} is missing${setting.required ? "" : " (optional)"}`;
  }
  // "is set", not "NAME: set": the redactor treats "NAME: word" as a credential.
  return setting.secret
    ? `${setting.name} is set`
    : `${setting.name}=${env[setting.name]}`;
}

/** The dry run's lines: every section, what it would call and what it may cost. */
export function describePlan(plan: LivePlan, env: LiveEnv): string[] {
  const lines: string[] = [];
  lines.push(`driver: ${shown(env, DRIVER_SETTING)}`);
  for (const { section, missing, selected } of plan.sections) {
    lines.push("");
    const state = selected
      ? missing.length === 0
        ? "runs"
        : `named, but not configured: set ${missing.join(", ")}`
      : missing.length === 0
        ? "configured, not named by --only"
        : `not configured: set ${missing.join(", ")}`;
    lines.push(`== ${section.id}: ${section.title} (${state})`);
    for (const setting of section.settings) {
      lines.push(`   ${shown(env, setting)}`);
    }
    lines.push("   would call:");
    for (const call of section.calls) {
      lines.push(`   - ${call}`);
    }
    lines.push(
      `   may cost up to ${usd(section.boundUsd)}: ${section.boundBasis}`,
    );
  }
  lines.push("");
  lines.push(
    `plan: ${plan.running.length} section(s) (${plan.running.map((one) => one.section.id).join(", ") || "none"}), up to ${usd(plan.boundUsd)}`,
  );
  return lines;
}

/**
 * A setting's kind, as `--help` and `--env-template` show it: "required" or
 * "optional", and "secret". Written in brackets before any colon, since the
 * redactor reads "NAME: word" after a credential-like name as a credential
 * and hides the word.
 */
function kindOf(setting: Setting): string {
  return `(${setting.required ? "required" : "optional"}${setting.secret ? ", secret" : ""})`;
}

/** The usage, with every setting and how to get it. */
export function usage(): string[] {
  const lines = [
    "bun --no-env-file e2e/live.ts [--only <sections>] [--dry-run] [--budget <usd>]",
    "bun e2e/live.ts --env-template [--only <sections>] > <a file outside the repository>",
    "",
    `  --only <a,b>    the sections to run: ${SECTION_IDS.join(", ")}`,
    "                  (default: every section whose settings are all set)",
    "  --dry-run       print every call and the cost bound; call nothing",
    `  --budget <usd>  refuse a plan that may cost more (default ${DEFAULT_BUDGET_USD})`,
    "  --env-template  print a commented shell template of the settings, secrets",
    "                  blank (only --only's sections, when given); call nothing",
    "",
    "  driver",
    ...settingHelp(DRIVER_SETTING),
  ];
  for (const section of SECTIONS) {
    lines.push("", `  ${section.id}: ${section.title}`);
    for (const one of section.settings) {
      lines.push(...settingHelp(one));
    }
  }
  return lines;
}

/** One setting's lines in `--help`. */
function settingHelp(setting: Setting): string[] {
  return [
    `    ${setting.name} ${kindOf(setting)} ${setting.about}`,
    `      get it: ${setting.howToGet}`,
  ];
}

/** The sections a template covers, each with the settings no earlier section listed. */
function templateSections(
  only: readonly SectionId[] | undefined,
): { section: Section; settings: Setting[] }[] {
  const listed = new Set<string>();
  const sections: { section: Section; settings: Setting[] }[] = [];
  for (const section of SECTIONS) {
    if (only !== undefined && !only.includes(section.id)) {
      continue;
    }
    const settings = section.settings.filter((one) => !listed.has(one.name));
    for (const one of settings) {
      listed.add(one.name);
    }
    sections.push({ section, settings });
  }
  return sections;
}

/** The sections (among `only`'s, when given) that read a setting. */
function readersOf(
  name: string,
  only: readonly SectionId[] | undefined,
): SectionId[] {
  return SECTIONS.filter(
    (section) =>
      (only === undefined || only.includes(section.id)) &&
      section.settings.some((one) => one.name === name),
  ).map((section) => section.id);
}

/** One setting's comment block and its blank `export` line. */
function templateBlock(setting: Setting, readers: readonly string[]): string[] {
  const need = setting.required
    ? `Required${readers.length === 0 ? "" : ` for ${readers.join(", ")}`}`
    : `Optional${readers.length === 0 ? "" : ` (${readers.join(", ")})`}; unset, ${setting.unset ?? "it is left out"}`;
  return [
    `# ${setting.name} ${kindOf(setting)} ${setting.about}`,
    `# ${need}.${setting.secret ? " It is a secret, so only whether it is set is ever printed." : ""}`,
    `# Format: ${setting.format}`,
    ...(setting.example === undefined ? [] : [`# Example: ${setting.example}`]),
    `# How to get it: ${setting.howToGet}`,
    `export ${setting.name}=`,
  ];
}

/**
 * The `--env-template` text: a commented shell file of every setting (or
 * only `only`'s sections' and the driver's), each once, every value blank.
 * Fill it in outside the repository and load it into one shell; the script
 * never reads it.
 */
export function envTemplate(only: readonly SectionId[] | undefined): string[] {
  const lines = [
    "# Settings for @bunnery/jobs' live checks (packages/jobs/e2e/live.ts).",
    `# Sections: ${(only ?? SECTION_IDS).join(", ")}. Every value is blank; secrets stay out of this template.`,
    "#",
    "# 1. Save it outside the repository, readable by you alone:",
    "#      bun e2e/live.ts --env-template > ~/bunnery-live.env && chmod 600 ~/bunnery-live.env",
    '# 2. Fill in the values. e2e/README.md, "Getting each setting", has every step and permission.',
    "# 3. Load it into this shell only, then check the plan and run:",
    "#      set -a; . ~/bunnery-live.env; set +a",
    "#      bun --no-env-file e2e/live.ts --dry-run",
    "#      bun --no-env-file e2e/live.ts",
    "# The script never reads this file: only the shell you loaded it into does.",
    "# A blank value is the same as unset.",
    "",
    "# == driver: every section's workers reach it",
    "",
    ...templateBlock(DRIVER_SETTING, []),
  ];
  for (const { section, settings } of templateSections(only)) {
    lines.push("", `# == ${section.id}: ${section.title}`);
    if (settings.length < section.settings.length) {
      const shared = section.settings
        .filter((one) => !settings.includes(one))
        .map((one) => one.name);
      lines.push(`# Also reads ${shared.join(", ")}, set above.`);
    }
    for (const one of settings) {
      lines.push("", ...templateBlock(one, readersOf(one.name, only)));
    }
  }
  return lines;
}
