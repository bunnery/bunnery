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
function needs(name: string, about: string): Setting {
  return { name, required: true, secret: false, about };
}

/** An optional, non-secret setting. */
function may(name: string, about: string): Setting {
  return { name, required: false, secret: false, about };
}

/** A required secret. */
function secret(name: string, about: string): Setting {
  return { name, required: true, secret: true, about };
}

/** An optional secret. */
function maySecret(name: string, about: string): Setting {
  return { name, required: false, secret: true, about };
}

/** The driver every section's workers reach. Read by the whole run. */
export const DRIVER_SETTING: Setting = secret(
  "LIVE_DRIVER_URL",
  "the driver database for this run, reachable from the cloud over TLS: postgres:// with sslmode=require (or verify-ca, verify-full), or rediss://",
);

/** The AWS settings ECS and Lambda share. */
const AWS_CREDENTIALS: readonly Setting[] = [
  secret("AWS_ACCESS_KEY_ID", "the access key id of the run's IAM principal"),
  secret("AWS_SECRET_ACCESS_KEY", "its secret access key"),
  maySecret("AWS_SESSION_TOKEN", "a session token, for temporary credentials"),
  needs("AWS_REGION", "the region, e.g. eu-west-1"),
];

/** The Google settings both Cloud Run sections share. */
const GOOGLE_SETTINGS: readonly Setting[] = [
  needs(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "the path of a service-account key file (the path is read, never printed with the file's contents)",
  ),
  needs("LIVE_GCP_PROJECT", "the Google Cloud project id"),
  needs("LIVE_GCP_REGION", "the region, e.g. europe-west1"),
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
      may(
        "LIVE_AWS_ROLE_ARN",
        "a second role to assume, for the assumeRole path (optional)",
      ),
      needs("LIVE_ECS_CLUSTER", "the cluster, with FARGATE and FARGATE_SPOT"),
      needs(
        "LIVE_ECS_TASK_DEFINITION",
        `the task definition (family:revision), whose container "worker" has an entryPoint running bun ${WORKER}`,
      ),
      needs("LIVE_ECS_SUBNET", "a subnet with outbound access to the driver"),
      needs("LIVE_ECS_SECURITY_GROUP", "a security group for the task"),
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
      needs(
        "LIVE_LAMBDA_FUNCTION",
        `the function's name; a container image running bun ${WORKER}`,
      ),
      needs("LIVE_LAMBDA_ARN", "the same function's ARN"),
      needs("LIVE_LAMBDA_ALIAS", "an alias of it, e.g. live"),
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
      secret("FLY_API_TOKEN", "a deploy token for the app (fly tokens deploy)"),
      needs("LIVE_FLY_APP", "the app"),
      needs("LIVE_FLY_REGION", "the region for created Machines, e.g. ams"),
      needs(
        "LIVE_FLY_MACHINES",
        "two stopped Machine ids of the app, comma-separated; create mode uses the first one's image",
      ),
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
      needs(
        "LIVE_CLOUD_RUN_JOB",
        `the job, whose container "worker" runs bun ${WORKER}`,
      ),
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
      needs(
        "LIVE_CLOUD_RUN_POOL",
        "the worker pool, deployed at 0 instances with the static arguments the dry run prints",
      ),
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
      needs("AZURE_TENANT_ID", "the service principal's tenant"),
      needs("AZURE_CLIENT_ID", "the service principal's client id"),
      secret("AZURE_CLIENT_SECRET", "its client secret"),
      needs("LIVE_AZURE_SUBSCRIPTION", "the subscription id"),
      needs("LIVE_AZURE_RESOURCE_GROUP", "the resource group"),
      needs(
        "LIVE_ACA_JOB",
        `the job, with a manual trigger, whose container "worker" runs bun ${WORKER}`,
      ),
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
      secret("RENDER_API_KEY", "an API key for the workspace"),
      needs(
        "LIVE_RENDER_SERVICE",
        `the base service (srv-…), built from a repository holding worker.ts (a copy of ${WORKER}), with LIVE_DRIVER_URL in its environment`,
      ),
      may("LIVE_RENDER_PLAN", "a plan other than the service's (optional)"),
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
      needs(
        "LIVE_SSH_KEY_FILE",
        "the private key's path (passed to ssh; this script never reads it)",
      ),
      needs("LIVE_SSH_HOST", "the host, which you control"),
      may("LIVE_SSH_PORT", "its port (default 22)"),
      needs("LIVE_SSH_USER", "the login user, with lingering on"),
      needs(
        "LIVE_SSH_HOST_KEY",
        "the host's public key, as ssh-keyscan prints it, from a channel you trust",
      ),
      needs("LIVE_SSH_BUN", "Bun's absolute path on the host"),
      needs(
        "LIVE_SSH_ENTRY",
        `the worker file's absolute path on the host (a copy of ${WORKER})`,
      ),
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
      default:
        throw new LiveUsageError(`unknown argument "${arg}" (see --help)`);
    }
  }
  return { only, dryRun, budgetUsd, help };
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

/** The usage, with every setting. */
export function usage(): string[] {
  const lines = [
    "bun --no-env-file e2e/live.ts [--only <sections>] [--dry-run] [--budget <usd>]",
    "",
    `  --only <a,b>    the sections to run: ${SECTION_IDS.join(", ")}`,
    "                  (default: every section whose settings are all set)",
    "  --dry-run       print every call and the cost bound; call nothing",
    `  --budget <usd>  refuse a plan that may cost more (default ${DEFAULT_BUDGET_USD})`,
    "",
    `  ${DRIVER_SETTING.name}: ${DRIVER_SETTING.about}`,
  ];
  for (const section of SECTIONS) {
    lines.push("", `  ${section.id}: ${section.title}`);
    for (const setting of section.settings) {
      lines.push(
        `    ${setting.name}${setting.required ? "" : " (optional)"}${setting.secret ? " [secret]" : ""}: ${setting.about}`,
      );
    }
  }
  return lines;
}
