/**
 * The live checks' run: each section's provider, built from the settings the
 * user exported, summoned through a real `BunJobs` on the run's driver.
 * Every handle a summon starts is recorded, and the run ends by stopping
 * whatever is still pending or running and listing it.
 *
 * It touches only what the user named: the clusters, functions, apps, jobs,
 * pools, services and hosts in the settings. It signs in to nothing on its
 * own: every credential comes from the run's environment, passed to the
 * provider explicitly, so no default chain looks further. Unpublished.
 */
import type { LogEvent } from "@bunnery/common";
import type { DriverConfig, SummonPolicy } from "../lib/index";
import type {
  ProviderCallContext,
  ProviderCheck,
  UnitStatus,
} from "../lib/provider/index";
import type { SummonFacet, Summoner } from "../lib/summon/index";
import type { LiveEnv, SectionId } from "./plan";
import { createLogger, noopLogger } from "@bunnery/common";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunJobs, summonStaticArgs } from "../lib/index";
import { ecsRunTask, lambdaInvoke } from "../lib/providers/aws";
import { acaJob } from "../lib/providers/azure";
import { flyMachines } from "../lib/providers/fly";
import { cloudRunJob, cloudRunWorkerPool } from "../lib/providers/google";
import { renderJob } from "../lib/providers/render";
import { sshSystemdRun } from "../lib/providers/ssh";

/** Where the run writes: every line goes through the redactor first. */
export interface LiveOutput {
  /** Writes one line. */
  line: (text: string) => void;
}

/** One summoned unit the run started, for the end of the run. */
interface StartedUnit {
  /** The facet that started it, which can say where it is and stop it. */
  facet: SummonFacet;
  /** The platform's handle. */
  handle: string;
  /** The section and step that started it. */
  where: string;
}

/** A scale-style unit the run must set back to zero, whatever happened. */
interface ScaledUnit {
  /** The facet that scaled it. */
  facet: SummonFacet;
  /** The namespace and queue it was summoned for. */
  namespace: string;
  /** The queue. */
  queue: string;
  /** The section and step that scaled it. */
  where: string;
}

/** What the run started, to stop and list at the end. */
export class StartedRegistry {
  /** Units started by handle. */
  readonly units: StartedUnit[] = [];
  /** Scale-style units to set back to zero. */
  readonly scaled: ScaledUnit[] = [];

  /** Records the handles one summon answered. */
  add(facet: SummonFacet, handles: readonly string[], where: string): void {
    for (const handle of handles) {
      if (!this.units.some((unit) => unit.handle === handle)) {
        this.units.push({ facet, handle, where });
      }
    }
  }
}

/** A summoner whose summons record every handle they start. */
export function recording(
  summoner: Summoner,
  registry: StartedRegistry,
  where: () => string,
): Summoner {
  const facet = summoner.summon;
  const recorded: SummonFacet = {
    ...facet,
    summon: async (request, context) => {
      if (facet.capabilities.style === "scale") {
        registry.scaled.push({
          facet,
          namespace: request.namespace,
          queue: request.queue,
          where: where(),
        });
      }
      const result = await facet.summon(request, context);
      if ("handles" in result && result.handles !== undefined) {
        registry.add(facet, result.handles, where());
      }
      return result;
    },
  };
  return { ...summoner, summon: recorded };
}

/** One variant of a section: a configured provider and what to run on it. */
interface Variant {
  /** Its label in the output. */
  label: string;
  /** The provider, built from the settings. */
  build: () => Summoner | Promise<Summoner>;
  /** Single summons to make, each for one queue and one job. */
  singles: number;
  /** A shared unit of two queues, with this count, when set. */
  shared?: { count: number };
  /** A summon cancelled at once. */
  cancel?: boolean;
  /** A run on fixed arguments: one namespace, printed static arguments, released to zero at the end. */
  fixedNamespace?: string;
}

/** One section's run: its variants, and a provider for a resource that does not exist. */
interface SectionRun {
  /** The variants, in order. */
  variants: readonly Variant[];
  /** A provider naming a resource that does not exist, for a read-only `validate()`. */
  missing?: () => Summoner;
}

/** The namespace the worker pool's run fixes, so its static arguments stay the same from run to run. */
const POOL_NAMESPACE = "bunnery-live-pool";

/** The suffix that names a resource no one has: read, never created. */
const MISSING = "bunnery-live-missing";

/** The environment's value of `name`; the plan has already refused a run without it. */
function read(env: LiveEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set`);
  }
  return value.trim();
}

/** The environment's value of `name`, or `undefined`. */
function readOptional(env: LiveEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

/** The AWS credentials the run was given: the environment's, explicitly, so no other source is read. */
function awsCredentials(env: LiveEnv): {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
} {
  const sessionToken = readOptional(env, "AWS_SESSION_TOKEN");
  return {
    accessKeyId: read(env, "AWS_ACCESS_KEY_ID"),
    secretAccessKey: read(env, "AWS_SECRET_ACCESS_KEY"),
    ...(sessionToken === undefined ? {} : { sessionToken }),
  };
}

/** Reads a Fly Machine's image from the Machines API's answer. */
export function readMachineImage(body: unknown): string | undefined {
  return readField(body, "config", (config) =>
    readField(config, "image", readImage),
  );
}

/** Reads `key` of an object with `read`, or answers `undefined` for anything else. */
function readField<T>(
  value: unknown,
  key: string,
  read: (field: unknown) => T | undefined,
): T | undefined {
  return typeof value === "object" && value !== null
    ? read(Reflect.get(value, key))
    : undefined;
}

/** Reads a non-empty image reference. */
function readImage(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The image of the first Machine the user named, for create mode. */
async function flyImage(env: LiveEnv, machine: string): Promise<string> {
  const app = read(env, "LIVE_FLY_APP");
  const response = await fetch(
    `https://api.machines.dev/v1/apps/${encodeURIComponent(app)}/machines/${encodeURIComponent(machine)}`,
    { headers: { authorization: `Bearer ${read(env, "FLY_API_TOKEN")}` } },
  );
  if (!response.ok) {
    throw new Error(
      `GET the Machine ${machine} answered ${response.status}: create mode needs its image`,
    );
  }
  const image = readMachineImage(await response.json());
  if (image === undefined) {
    throw new Error(`the Machine ${machine} has no config.image`);
  }
  return image;
}

/** The section's variants, from the settings. */
function sectionRun(id: SectionId, env: LiveEnv): SectionRun {
  switch (id) {
    case "ecs": {
      const base = {
        region: read(env, "AWS_REGION"),
        cluster: read(env, "LIVE_ECS_CLUSTER"),
        taskDefinition: read(env, "LIVE_ECS_TASK_DEFINITION"),
        container: "worker",
        subnets: [read(env, "LIVE_ECS_SUBNET")],
        securityGroups: [read(env, "LIVE_ECS_SECURITY_GROUP")],
        assignPublicIp: true,
        credentials: awsCredentials(env),
      };
      const role = readOptional(env, "LIVE_AWS_ROLE_ARN");
      return {
        variants: [
          {
            label: "fargate",
            build: () => ecsRunTask(base),
            singles: 3,
            shared: { count: 2 },
            cancel: true,
          },
          {
            label: "fargate-spot",
            build: () => ecsRunTask({ ...base, capacity: "FARGATE_SPOT" }),
            singles: 1,
          },
          ...(role === undefined
            ? []
            : [
                {
                  label: "assume-role",
                  build: () =>
                    ecsRunTask({
                      ...base,
                      credentials: {
                        assumeRole: {
                          roleArn: role,
                          credentials: awsCredentials(env),
                        },
                      },
                    }),
                  singles: 1,
                },
              ]),
        ],
        missing: () =>
          ecsRunTask({ ...base, cluster: `${base.cluster}-${MISSING}` }),
      };
    }
    case "lambda": {
      const base = {
        region: read(env, "AWS_REGION"),
        credentials: awsCredentials(env),
      };
      const name = read(env, "LIVE_LAMBDA_FUNCTION");
      return {
        variants: [
          {
            label: "by-name",
            build: () => lambdaInvoke({ ...base, functionName: name }),
            singles: 3,
            shared: { count: 1 },
          },
          {
            label: "by-arn",
            build: () =>
              lambdaInvoke({
                ...base,
                functionName: read(env, "LIVE_LAMBDA_ARN"),
              }),
            singles: 3,
          },
          {
            label: "by-alias",
            build: () =>
              lambdaInvoke({
                ...base,
                functionName: name,
                qualifier: read(env, "LIVE_LAMBDA_ALIAS"),
              }),
            singles: 1,
          },
        ],
        missing: () =>
          lambdaInvoke({ ...base, functionName: `${name}-${MISSING}` }),
      };
    }
    case "fly": {
      const app = read(env, "LIVE_FLY_APP");
      const token = read(env, "FLY_API_TOKEN");
      const machines = read(env, "LIVE_FLY_MACHINES")
        .split(",")
        .map((machine) => machine.trim())
        .filter((machine) => machine !== "");
      const first = machines[0] ?? "";
      return {
        variants: [
          {
            label: "wake",
            build: () => flyMachines({ app, token, mode: "wake", machines }),
            singles: 3,
          },
          {
            label: "create",
            build: async () =>
              flyMachines({
                app,
                token,
                mode: "create",
                region: read(env, "LIVE_FLY_REGION"),
                config: {
                  image: await flyImage(env, first),
                  init: { cmd: ["bun", "worker.ts"] },
                  stop_config: { signal: "SIGTERM", timeout: 30 },
                },
              }),
            singles: 3,
            shared: { count: 1 },
            cancel: true,
          },
        ],
      };
    }
    case "cloud-run":
    case "cloud-run-pool": {
      const base = {
        project: read(env, "LIVE_GCP_PROJECT"),
        region: read(env, "LIVE_GCP_REGION"),
      };
      if (id === "cloud-run-pool") {
        const workerPool = read(env, "LIVE_CLOUD_RUN_POOL");
        return {
          variants: [
            {
              label: "pool",
              build: () =>
                cloudRunWorkerPool({ ...base, workerPool, maxInstances: 2 }),
              singles: 1,
              fixedNamespace: POOL_NAMESPACE,
            },
          ],
          missing: () =>
            cloudRunWorkerPool({
              ...base,
              workerPool: `${workerPool}-${MISSING}`,
              maxInstances: 2,
            }),
        };
      }
      const job = read(env, "LIVE_CLOUD_RUN_JOB");
      return {
        variants: [
          {
            label: "job",
            build: () => cloudRunJob({ ...base, job, container: "worker" }),
            singles: 3,
            shared: { count: 2 },
            cancel: true,
          },
        ],
        missing: () => cloudRunJob({ ...base, job: `${job}-${MISSING}` }),
      };
    }
    case "aca": {
      const base = {
        subscription: read(env, "LIVE_AZURE_SUBSCRIPTION"),
        resourceGroup: read(env, "LIVE_AZURE_RESOURCE_GROUP"),
        container: "worker",
        credentials: {
          tenantId: read(env, "AZURE_TENANT_ID"),
          clientId: read(env, "AZURE_CLIENT_ID"),
          clientSecret: read(env, "AZURE_CLIENT_SECRET"),
        },
      };
      const job = read(env, "LIVE_ACA_JOB");
      return {
        variants: [
          {
            label: "job",
            build: () => acaJob({ ...base, job }),
            singles: 3,
            shared: { count: 2 },
            cancel: true,
          },
        ],
        missing: () => acaJob({ ...base, job: `${job}-${MISSING}` }),
      };
    }
    case "render": {
      const base = {
        service: read(env, "LIVE_RENDER_SERVICE"),
        command: "bun worker.ts",
        apiKey: read(env, "RENDER_API_KEY"),
      };
      const plan = readOptional(env, "LIVE_RENDER_PLAN");
      return {
        variants: [
          {
            label: "job",
            build: () => renderJob(base),
            singles: 3,
            shared: { count: 1 },
            cancel: true,
          },
          ...(plan === undefined
            ? []
            : [
                {
                  label: `plan-${plan}`,
                  build: () => renderJob({ ...base, plan }),
                  singles: 1,
                },
              ]),
        ],
        missing: () => renderJob({ ...base, service: `srv-${MISSING}` }),
      };
    }
    case "ssh": {
      const port = readOptional(env, "LIVE_SSH_PORT");
      const base = {
        hosts: [
          {
            host: read(env, "LIVE_SSH_HOST"),
            hostKey: read(env, "LIVE_SSH_HOST_KEY"),
            ...(port === undefined ? {} : { port: Number(port) }),
          },
        ],
        user: read(env, "LIVE_SSH_USER"),
        identityFile: read(env, "LIVE_SSH_KEY_FILE"),
        bun: read(env, "LIVE_SSH_BUN"),
        entry: read(env, "LIVE_SSH_ENTRY"),
      };
      return {
        variants: [
          {
            label: "systemd-run",
            build: () => sshSystemdRun(base),
            singles: 3,
            shared: { count: 1 },
            cancel: true,
          },
        ],
        missing: () =>
          sshSystemdRun({ ...base, entry: `${base.entry}.${MISSING}` }),
      };
    }
  }
}

/**
 * The static arguments a lookup pool of `summoner` is deployed with, for the
 * run's one queue. They name the namespace, the queue and the provider's
 * kind and grace, never a setting, and reading them calls nothing: the
 * context's file driver is never opened (a memory driver is refused for a
 * summon, since no other process could reach it).
 */
async function staticArgs(
  summoner: Summoner,
  namespace: string,
): Promise<string[]> {
  const jobs = new BunJobs({
    namespace,
    driver: { type: "file", root: join(tmpdir(), "bunnery-live-unopened") },
    logger: noopLogger,
    summon: { "single-1": policy(summoner) },
  });
  try {
    return summonStaticArgs(jobs, "single-1");
  } finally {
    await jobs.close();
  }
}

/**
 * The static arguments to deploy the `cloud-run-pool` section's pool with,
 * for the dry run: the same for every project, region and pool, so they are
 * read from a pool config of placeholders, and nothing is called.
 */
export async function poolStaticArgs(): Promise<string[]> {
  return await staticArgs(
    cloudRunWorkerPool({
      project: "my-live-project",
      region: "europe-west1",
      workerPool: "bunnery-live-pool",
      maxInstances: 2,
    }),
    POOL_NAMESPACE,
  );
}

/** The driver config for the run's URL; the plan has already refused any other. */
export function driverConfig(url: string): DriverConfig {
  return new URL(url).protocol === "rediss:"
    ? { type: "redis", url }
    : { type: "sql", adapter: "postgres", url };
}

/** A step's outcome, for the summary. */
interface StepResult {
  /** The section, variant and step. */
  where: string;
  /** Whether it did what it was meant to. */
  ok: boolean;
  /** What it found. */
  detail: string;
}

/** How long one job may take to be claimed and finish: a unit's boot plus its work. */
const JOB_DEADLINE_MS = 10 * 60_000;

/** How often the run reads a job back while it waits. */
const JOB_POLL_MS = 2_000;

/** The run's state, shared by every section. */
interface RunContext {
  /** Where lines go, redacted. */
  out: LiveOutput;
  /** The driver every worker reaches. */
  driver: DriverConfig;
  /** What the run started. */
  registry: StartedRegistry;
  /** Every namespace the run made, purged at the end. */
  namespaces: Set<string>;
  /** Each step's outcome. */
  results: StepResult[];
  /** Set when the run is asked to stop. */
  signal: AbortSignal;
  /** This run's id, in every namespace it makes. */
  runId: string;
  /** The run's environment. */
  env: LiveEnv;
}

/** The run's logger: warnings and errors only, through the redactor. */
function runLogger(out: LiveOutput) {
  return createLogger({
    level: "warn",
    sink: (event: LogEvent) => {
      out.line(
        `   [${event.level}] ${event.message}${event.error === undefined ? "" : `: ${event.error.message}`}`,
      );
    },
  });
}

/** Prints a `validate()`'s checks, and answers whether none failed. */
function printChecks(
  out: LiveOutput,
  checks: readonly ProviderCheck[],
): boolean {
  for (const check of checks) {
    out.line(
      `   ${check.status.padEnd(4)} ${check.id}${check.detail === undefined ? "" : `: ${check.detail}`}`,
    );
  }
  return checks.every((check) => check.status !== "fail");
}

/** Waits for a job to finish, and answers how long after `since` it was claimed, in ms. */
async function waitForJob(
  jobs: BunJobs,
  queue: string,
  id: string,
  since: number,
  signal: AbortSignal,
): Promise<{ claimedAfterMs?: number; state: string }> {
  const deadline = Date.now() + JOB_DEADLINE_MS;
  while (Date.now() < deadline && !signal.aborted) {
    const job = await jobs.queue(queue).getJob(id);
    if (job === null) {
      return { state: "gone" };
    }
    if (job.finishedOn !== null) {
      return {
        state: job.state,
        ...(job.processedOn === null
          ? {}
          : { claimedAfterMs: job.processedOn - since }),
      };
    }
    await Bun.sleep(JOB_POLL_MS);
  }
  return { state: signal.aborted ? "stopped by the run" : "not done in time" };
}

/** A summon policy that runs only when the run checks it. */
function policy(summoner: Summoner): SummonPolicy {
  return {
    summoner,
    triggers: { onAdd: false, events: false, poll: false },
    cooldown: 0,
  };
}

/** Runs one summon for one queue and waits for its job. */
async function single(
  context: RunContext,
  summoner: Summoner,
  namespace: string,
  queue: string,
  where: string,
): Promise<void> {
  const jobs = new BunJobs({
    namespace,
    driver: context.driver,
    logger: runLogger(context.out),
    summon: { [queue]: policy(summoner) },
  });
  try {
    const job = await jobs.queue(queue).add("live", { where });
    const since = Date.now();
    const result = await jobs.summonController(queue).check({ force: true });
    if (result.action !== "summoned") {
      record(context, where, false, `no attempt: ${result.action}`);
      return;
    }
    context.out.line(`   ${where}: ${result.outcome} (attempt ${result.id})`);
    if (result.outcome !== "started" && result.outcome !== "deduped") {
      record(context, where, false, `outcome ${result.outcome}`);
      return;
    }
    const done = await waitForJob(jobs, queue, job.id, since, context.signal);
    const claimed =
      done.claimedAfterMs === undefined
        ? "never claimed"
        : `claimed after ${(done.claimedAfterMs / 1000).toFixed(1)} s`;
    record(
      context,
      where,
      done.state === "completed",
      `${result.outcome}, job ${done.state}, ${claimed}`,
    );
  } finally {
    await jobs.close();
  }
}

/** Runs one shared unit of two queues, one job each, and waits for both. */
async function sharedUnit(
  context: RunContext,
  summoner: Summoner,
  namespace: string,
  count: number,
  where: string,
): Promise<void> {
  const queues = ["shared-a", "shared-b"];
  const jobs = new BunJobs({
    namespace,
    driver: context.driver,
    logger: runLogger(context.out),
    summon: [
      {
        ...policy(summoner),
        queues,
        group: { name: "shared", unit: "shared" },
        jobsPerWorker: 1,
        maxWorkers: count,
      },
    ],
  });
  try {
    const added = await Promise.all(
      queues.map(async (queue) => {
        const ids: string[] = [];
        for (let index = 0; index < count; index++) {
          ids.push((await jobs.queue(queue).add("live", { where })).id);
        }
        return { queue, ids };
      }),
    );
    const since = Date.now();
    const result = await jobs
      .summonController(queues[0])
      .check({ force: true });
    if (result.action !== "summoned") {
      record(context, where, false, `no attempt: ${result.action}`);
      return;
    }
    context.out.line(`   ${where}: ${result.outcome} (attempt ${result.id})`);
    const waits = await Promise.all(
      added.flatMap(({ queue, ids }) =>
        ids.map(async (id) => ({
          queue,
          done: await waitForJob(jobs, queue, id, since, context.signal),
        })),
      ),
    );
    const all = waits.every(({ done }) => done.state === "completed");
    record(
      context,
      where,
      all,
      waits
        .map(
          ({ queue, done }) =>
            `${queue} ${done.state}${done.claimedAfterMs === undefined ? "" : ` after ${(done.claimedAfterMs / 1000).toFixed(1)} s`}`,
        )
        .join(", "),
    );
  } finally {
    await jobs.close();
  }
}

/** Summons once and cancels the unit at once, then reads its state. */
async function cancelled(
  context: RunContext,
  summoner: Summoner,
  namespace: string,
  where: string,
): Promise<void> {
  const facet = summoner.summon;
  if (facet.cancel === undefined) {
    record(context, where, true, "skipped: the provider has no cancel()");
    return;
  }
  const before = context.registry.units.length;
  const jobs = new BunJobs({
    namespace,
    driver: context.driver,
    logger: runLogger(context.out),
    summon: { cancel: policy(summoner) },
  });
  try {
    await jobs.queue("cancel").add("live", { where });
    const result = await jobs.summonController("cancel").check({
      force: true,
    });
    const handles = context.registry.units
      .slice(before)
      .map((unit) => unit.handle);
    if (result.action !== "summoned" || handles.length === 0) {
      record(context, where, false, "nothing started to cancel");
      return;
    }
    await facet.cancel(handles, callContext(context.out, context.signal));
    await Bun.sleep(5_000);
    const states =
      facet.status === undefined
        ? "the provider has no status()"
        : (
            await facet.status(
              handles,
              callContext(context.out, context.signal),
            )
          )
            .map(describeUnit)
            .join(", ");
    record(context, where, true, `cancelled: ${states}`);
  } finally {
    await jobs.close();
  }
}

/** A provider call's context, for the run's own calls. */
function callContext(
  out: LiveOutput,
  signal: AbortSignal,
): ProviderCallContext {
  return {
    signal,
    logger: runLogger(out),
    fetch,
    now: () => Date.now(),
  };
}

/** One unit's state, as a line. */
function describeUnit(unit: UnitStatus): string {
  return `${unit.handle} ${unit.state}${unit.exitCode === undefined ? "" : ` (exit ${unit.exitCode})`}${unit.detail === undefined ? "" : ` ${unit.detail}`}`;
}

/** Records one step's outcome and prints it. */
function record(
  context: RunContext,
  where: string,
  ok: boolean,
  detail: string,
): void {
  context.results.push({ where, ok, detail });
  context.out.line(`   ${ok ? "ok  " : "FAIL"} ${where}: ${detail}`);
}

/** Runs one section. A step that throws is recorded, and the next one runs. */
async function runSection(context: RunContext, id: SectionId): Promise<void> {
  const plan = sectionRun(id, context.env);
  if (plan.missing !== undefined) {
    const where = `${id}/missing-resource`;
    try {
      context.out.line(
        `-- ${where}: validate() of a resource that does not exist`,
      );
      printChecks(context.out, await plan.missing().validate());
      record(context, where, true, "read only; its checks are above");
    } catch (error) {
      record(context, where, true, `refused: ${readMessage(error)}`);
    }
  }
  for (const variant of plan.variants) {
    if (context.signal.aborted) {
      return;
    }
    const label = `${id}/${variant.label}`;
    let step = label;
    let summoner: Summoner;
    try {
      summoner = recording(await variant.build(), context.registry, () => step);
    } catch (error) {
      record(context, label, false, `not built: ${readMessage(error)}`);
      continue;
    }
    context.out.line(`-- ${label}: validate()`);
    try {
      const passed = printChecks(context.out, await summoner.validate());
      record(
        context,
        `${label}/validate`,
        passed,
        passed ? "passed" : "a check failed",
      );
    } catch (error) {
      record(context, `${label}/validate`, false, readMessage(error));
    }
    const namespace =
      variant.fixedNamespace ??
      `bunnery-live-${context.runId}-${id}-${variant.label}`;
    context.namespaces.add(namespace);
    if (variant.fixedNamespace !== undefined) {
      context.out.line(
        `   the pool's static arguments: ${(await staticArgs(summoner, namespace)).join(" ")}`,
      );
    }
    for (let index = 1; index <= variant.singles; index++) {
      if (context.signal.aborted) {
        return;
      }
      step = `${label}/single-${index}`;
      await guarded(context, step, () =>
        single(context, summoner, namespace, `single-${index}`, step),
      );
    }
    if (variant.shared !== undefined && !context.signal.aborted) {
      step = `${label}/shared`;
      await guarded(context, step, () =>
        sharedUnit(context, summoner, namespace, variant.shared!.count, step),
      );
    }
    if (variant.cancel === true && !context.signal.aborted) {
      step = `${label}/cancel`;
      await guarded(context, step, () =>
        cancelled(context, summoner, namespace, step),
      );
    }
  }
}

/** Runs a step, recording a throw as its failure. */
async function guarded(
  context: RunContext,
  where: string,
  step: () => Promise<void>,
): Promise<void> {
  try {
    await step();
  } catch (error) {
    record(context, where, false, readMessage(error));
  }
}

/** An error's message, or what was thrown. */
function readMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Stops every unit the run started that is still pending or running, sets
 * every scale-style unit back to zero, and answers the units it could not
 * confirm stopped.
 */
export async function stopEverything(
  registry: StartedRegistry,
  out: LiveOutput,
): Promise<string[]> {
  const left: string[] = [];
  // Its own deadline: the run's signal may already be aborted.
  const call = callContext(out, AbortSignal.timeout(60_000));
  for (const unit of registry.scaled) {
    try {
      await unit.facet.release?.(
        { namespace: unit.namespace, queue: unit.queue, target: 0 },
        call,
      );
      out.line(`   released to 0: ${unit.where}`);
    } catch (error) {
      left.push(
        `${unit.where}: the release to 0 failed: ${readMessage(error)}`,
      );
    }
  }
  const byFacet = new Map<SummonFacet, StartedUnit[]>();
  for (const unit of registry.units) {
    byFacet.set(unit.facet, [...(byFacet.get(unit.facet) ?? []), unit]);
  }
  for (const [facet, units] of byFacet) {
    const handles = units.map((unit) => unit.handle);
    let live: readonly string[] = handles;
    if (facet.status !== undefined) {
      try {
        live = (await facet.status(handles, call))
          .filter(
            (unit) => unit.state === "pending" || unit.state === "running",
          )
          .map((unit) => unit.handle);
      } catch (error) {
        out.line(`   status() failed: ${readMessage(error)}`);
      }
    }
    if (live.length === 0) {
      continue;
    }
    if (facet.cancel === undefined) {
      left.push(
        ...live.map((handle) => `${handle}: the provider cannot stop it`),
      );
      continue;
    }
    try {
      await facet.cancel(live, call);
      out.line(`   stopped: ${live.join(", ")}`);
    } catch (error) {
      left.push(
        ...live.map(
          (handle) => `${handle}: stop failed: ${readMessage(error)}`,
        ),
      );
    }
  }
  return left;
}

/** Runs the sections, then stops what they started and purges their namespaces. Answers the exit code. */
export async function runLive(options: {
  /** The sections, in order. */
  sections: readonly SectionId[];
  /** The run's environment. */
  env: LiveEnv;
  /** Where lines go, already redacted. */
  out: LiveOutput;
  /** Aborted when the run is asked to stop. */
  signal: AbortSignal;
}): Promise<number> {
  const context: RunContext = {
    out: options.out,
    driver: driverConfig(read(options.env, "LIVE_DRIVER_URL")),
    registry: new StartedRegistry(),
    namespaces: new Set(),
    results: [],
    signal: options.signal,
    runId: Date.now().toString(36),
    env: options.env,
  };
  try {
    for (const id of options.sections) {
      if (context.signal.aborted) {
        break;
      }
      options.out.line("");
      options.out.line(`== ${id}`);
      await runSection(context, id);
    }
  } finally {
    options.out.line("");
    options.out.line("== the end: stopping what the run started");
    const left = await stopEverything(context.registry, options.out);
    for (const namespace of context.namespaces) {
      const jobs = new BunJobs({ namespace, driver: context.driver });
      try {
        await jobs.purge();
      } catch (error) {
        left.push(
          `namespace ${namespace}: purge failed: ${readMessage(error)}`,
        );
      } finally {
        await jobs.close();
      }
    }
    options.out.line(
      `   started ${context.registry.units.length} unit(s), scaled ${context.registry.scaled.length}; purged ${context.namespaces.size} namespace(s)`,
    );
    if (left.length === 0) {
      options.out.line("   nothing is left running that the run knows of");
    } else {
      options.out.line("   STILL RUNNING OR UNCONFIRMED, stop these by hand:");
      for (const line of left) {
        options.out.line(`   - ${line}`);
      }
    }
  }
  const failed = context.results.filter((result) => !result.ok);
  options.out.line("");
  options.out.line(
    `${context.results.length - failed.length} of ${context.results.length} steps ok${context.signal.aborted ? " (stopped early)" : ""}`,
  );
  return failed.length === 0 && !context.signal.aborted ? 0 : 1;
}
