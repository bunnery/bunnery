/**
 * Requiring isolation: a compute provider declares how isolated its units
 * are (`capabilities.isolation`), and a queue's summon policy names the least
 * it accepts (`requireIsolation`).
 *
 * ```bash
 * bun 02-queues/summon-isolation.ts
 * ```
 *
 * ```ts
 * summon: {
 *   untrusted: {
 *     summoner: sandbox(config),
 *     // A microVM per job, with no network access; a bare "container" asks for the boundary alone.
 *     requireIsolation: { boundary: "microvm", perJob: true, egress: "none" },
 *   },
 * }
 * ```
 *
 * The providers here start nothing: every trigger is off, so only the
 * declarations and the policy's check run. Summoning needs a backend another
 * process can reach, so on the memory driver this runs on a temporary SQLite
 * file.
 *
 * The points that are easy to get wrong:
 *
 * - **Boundaries rank, weakest first**: `none` < `container` < `gvisor` <
 *   `microvm` = `vm`. A requirement is met by its boundary or a stronger
 *   one; `microvm` and `vm` meet each other.
 * - **Declaring nothing promises nothing.** A provider without `isolation`
 *   counts as `{ boundary: "none", perJob: false, egress: "open" }`, and
 *   `localCompute` declares exactly that: both meet only `"none"`.
 * - **`perJob` and `egress` are checked only when asked for.** `egress` is the
 *   most open network access accepted, so `"restricted"` is met by
 *   `"restricted"` and `"none"`.
 * - **The refusal is a `ConfigError` when the controller binds the
 *   provider**, naming everything it lacks: at construction for a provider
 *   whose config is ready, and once it is ready for one whose config
 *   validates asynchronously. Then every `check()` throws it, and the summon
 *   status reads `summoner.readiness: "failed"`.
 * - **It reads only what the provider declares.** It trusts the provider to
 *   describe its platform truthfully, and checks nothing on the platform.
 */
import type { SummonPolicy } from "@bunnery/jobs";
import type {
  SummonCapabilities,
  SummonFacet,
  SummonIsolation,
} from "@bunnery/jobs/provider";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import {
  BunJobs,
  ConfigError,
  createJobsApi,
  JOBS_API_ACTIONS,
  JOBS_API_OPT_IN_ACTIONS,
} from "@bunnery/jobs";
import {
  defineComputeProvider,
  localCompute,
  toStandardSchema,
} from "@bunnery/jobs/provider";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Requiring isolation: what a provider declares, what a policy accepts");

/** Every trigger off: nothing here summons on its own. */
const QUIET = { onAdd: false, events: false, poll: false } as const;

/** What every sandbox provider here declares, apart from its isolation. */
const BASE: SummonCapabilities = {
  style: "launch",
  dedupe: { kind: "none" },
  passes: "argv",
  bootBudgetMs: 60_000,
  shutdown: { signal: "SIGTERM", graceMs: 10_000 },
  maxLifetimeMs: null,
  enforcesLifetime: false,
};

/**
 * A provider declaring `isolation` (or none), named `name`. With `ready`, its
 * config validates only once that promise resolves, as a config read from a
 * secret store does.
 */
function sandbox(
  name: string,
  isolation: SummonIsolation | undefined,
  ready?: Promise<void>,
) {
  return defineComputeProvider<{ pool: string }, { pool: string }>({
    name: `example-${name}`,
    version: "1.0.0",
    kind: name,
    apiVersion: { core: "0.1", summon: "0.1" },
    config: toStandardSchema<{ pool: string }, { pool: string }>((input) =>
      ready === undefined
        ? { value: input as { pool: string } }
        : ready.then(() => ({ value: input as { pool: string } })),
    ),
    summon: (): SummonFacet => ({
      capabilities: isolation === undefined ? BASE : { ...BASE, isolation },
      // Never called: the triggers are off and no check runs.
      summon: () => Promise.resolve({ status: "started", handles: [] }),
    }),
  })({ pool: "jobs" });
}

const driver = crossProcessDriver();
const opened: BunJobs[] = [];

/** A jobs context summoning queue `untrusted` with this policy. */
function context(
  label: string,
  policy: Omit<SummonPolicy, "triggers">,
): BunJobs {
  const jobs = new BunJobs({
    namespace: exampleNamespace(`examples-summon-isolation-${label}`),
    driver,
    // Quiet: the warnings a summoner on one host and an experimental API log.
    logger: noopLogger,
    summon: { untrusted: { ...policy, triggers: QUIET } },
  });
  opened.push(jobs);
  return jobs;
}

/** Whether a context with this policy builds, its controller accepting the summoner. */
function builds(label: string, policy: Parameters<typeof context>[1]): boolean {
  try {
    context(label, policy);
    return true;
  } catch (error) {
    show(`${label} refused`, (error as Error).message);
    return false;
  }
}

const MICROVM: SummonIsolation = {
  boundary: "microvm",
  perJob: true,
  egress: "none",
};

try {
  /* ------------------------------------------------------------------ */
  step("1. A provider that declares enough runs, and both show it");

  const firecracker = sandbox("firecracker", MICROVM);
  const met = context("met", {
    summoner: firecracker,
    requireIsolation: { boundary: "gvisor", perJob: true },
  });
  const status = await met.summonController("untrusted").status();
  show("declared", status.summoner?.capabilities?.isolation);
  show("required", status.policy?.requireIsolation);
  checkEqual("the summoner is ready", status.summoner?.readiness, "ready");
  checkEqual(
    "the status carries what it declares",
    status.summoner?.capabilities?.isolation,
    MICROVM,
  );
  checkEqual(
    "and the requirement, as it was given",
    status.policy?.requireIsolation,
    { boundary: "gvisor", perJob: true },
  );
  check(
    "requireIsolation is among the keys the policy set",
    status.policy?.explicit.includes("requireIsolation") === true,
  );
  // microvm and vm rank the same: each meets the other.
  check(
    "a microVM meets a requirement of vm",
    builds("vm", { summoner: firecracker, requireIsolation: "vm" }),
  );

  /* ------------------------------------------------------------------ */
  step("2. One that declares less is refused at construction, naming it");

  const runsc = sandbox("gvisor", {
    boundary: "gvisor",
    perJob: false,
    egress: "restricted",
  });
  await checkRejects(
    "a gVisor sandbox shared by its jobs, for a microVM per job",
    () => context("short", { summoner: runsc, requireIsolation: MICROVM }),
    {
      name: "ConfigError",
      message:
        /^requireIsolation is not met: the summoner lacks a "microvm" boundary \(it declares "gvisor"\), a boundary per job \(its jobs share one\), egress "none" or stricter \(it declares "restricted"\)$/,
    },
  );
  check(
    "the same provider meets a container with restricted egress at most",
    builds("egress", {
      summoner: runsc,
      requireIsolation: { boundary: "container", egress: "restricted" },
    }),
  );

  /* ------------------------------------------------------------------ */
  step("3. Declaring nothing promises nothing: localCompute meets only none");

  const local = localCompute({
    entry: new URL("./helpers/summoned-entry.ts", import.meta.url).pathname,
  });
  checkEqual(
    "localCompute declares no isolation",
    local.summon.capabilities.isolation,
    {
      boundary: "none",
      perJob: false,
      egress: "open",
    },
  );
  const refused = await checkRejects(
    "localCompute, for a container",
    () => context("local", { summoner: local, requireIsolation: "container" }),
    {
      name: "ConfigError",
      message:
        /the summoner lacks a "container" boundary \(it declares "none"\)/,
    },
  );
  check("it is a ConfigError", refused instanceof ConfigError);
  await checkRejects(
    "a provider that declares nothing at all, for a container",
    () =>
      context("silent", {
        summoner: sandbox("silent", undefined),
        requireIsolation: "container",
      }),
    {
      name: "ConfigError",
      message:
        /^requireIsolation is not met: the summoner declares no isolation, so it has none of a "container" boundary/,
    },
  );
  check(
    "localCompute meets a requirement of none",
    builds("none", { summoner: local, requireIsolation: "none" }),
  );

  /* ------------------------------------------------------------------ */
  step("4. A config that validates later is checked once it is ready");

  let release!: () => void;
  const secretStore = new Promise<void>((resolve) => {
    release = resolve;
  });
  const late = sandbox("late", undefined, secretStore);
  const pending = context("late", { summoner: late, requireIsolation: "vm" });
  const controller = pending.summonController("untrusted");
  checkEqual(
    "built without a refusal: nothing is declared yet",
    (await controller.status()).summoner?.readiness,
    "pending",
  );
  release();
  await late.ready;
  await checkRejects(
    "its next check, once the config is ready",
    () => controller.check(),
    { name: "ConfigError", message: /declares no isolation/ },
  );
  await checkRejects("and every check after it", () => controller.check(), {
    name: "ConfigError",
  });
  checkEqual(
    "the summon status reads readiness failed",
    (await controller.status()).summoner?.readiness,
    "failed",
  );

  /* ------------------------------------------------------------------ */
  step("5. The management API serves both");

  // A provider that declares nothing, kept by a queue that requires nothing.
  const quiet = sandbox("quiet", undefined);
  context("quiet", { summoner: quiet });
  const api = createJobsApi({
    jobs: met,
    basePath: "/jobs-api",
    authorize: () => true,
    // The provider routes are opt-in: the defaults plus providers.read.
    actions: JOBS_API_ACTIONS.filter(
      (action) =>
        !JOBS_API_OPT_IN_ACTIONS.has(action) || action === "providers.read",
    ),
  });
  const adapter = new BunHttpAdapter(0);
  adapter.use(api.basePath, api.router);
  await met.queue("untrusted").add("render", {});
  const summon = (await (
    await adapter.fetch("/jobs-api/queues/untrusted/summon")
  ).json()) as {
    summoner: { capabilities: { isolation?: SummonIsolation } };
    policy: { requireIsolation?: unknown };
  };
  checkEqual(
    "GET /queues/untrusted/summon: the declared isolation",
    summon.summoner.capabilities.isolation,
    MICROVM,
  );
  checkEqual("and the requirement", summon.policy.requireIsolation, {
    boundary: "gvisor",
    perJob: true,
  });
  const providers = (await (
    await adapter.fetch("/jobs-api/providers")
  ).json()) as {
    providers: { provider: { name: string }; isolation?: SummonIsolation }[];
  };
  const listed = (name: string) =>
    providers.providers.find((entry) => entry.provider.name === name);
  checkEqual(
    "GET /providers: a ready provider's declared isolation",
    listed("example-firecracker")?.isolation,
    MICROVM,
  );
  const silent = listed("example-quiet");
  check("one that declares nothing is listed", silent !== undefined);
  check("with no isolation", silent !== undefined && !("isolation" in silent));
} finally {
  for (const jobs of opened) {
    await jobs.close();
  }
}

summary();
