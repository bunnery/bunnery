/**
 * Summoning a worker on Fly Machines: `flyMachines` from
 * `@bunnery/jobs/providers/fly`, waking a stopped Machine of a pool (the
 * default) or creating one per unit.
 *
 * ```bash
 * bun 02-queues/fly-machines.ts
 * ```
 *
 * ```ts
 * // Wake one of a pool of stopped Machines.
 * summon: { emails: { summoner: flyMachines({ app: "jobs-workers", machines: ["148ed193b95389", "e784a1b2c3d4e5"] }) } }
 *
 * // Or create one per unit, with the summon arguments after init.cmd.
 * flyMachines({ app: "jobs-workers", mode: "create", config: { image: "registry.fly.io/jobs-workers:latest", init: { cmd: ["bun", "worker.ts"] } } })
 * ```
 *
 * Nothing here reaches Fly: `endpoint` points at a local stand-in for the
 * Machines API, which starts nothing, and the token is a placeholder.
 *
 * The points that are easy to get wrong:
 *
 * - **A pool Machine is started under a lease**, so two controllers never
 *   start the same one, and the lease is released after.
 * - **A pool Machine gets no summon arguments**: its command was fixed when
 *   it was created, so a policy's `env` is refused.
 * - **`"create"` mode puts the arguments after `config.init.cmd`** and sets
 *   `auto_destroy`, so the Machine is gone once its worker exits.
 * - **`validate()` warns about a Machine with services**: Fly Proxy may stop
 *   it under a running worker.
 * - **Fly's refusals map to the controller's kinds**: a `402` is a quota
 *   (`unavailable`, counted), a `429` throttled (`unavailable`, not counted,
 *   waiting out `Retry-After`), and an error naming insufficient resources
 *   `unavailable` with its reason.
 * - **`stop_config` is the declared shutdown**: its signal, and its timeout
 *   (nanoseconds, up to 300 s) as the grace.
 */
import { noopLogger } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { flyMachines } from "@bunnery/jobs/providers/fly";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Summoning a worker on Fly Machines: flyMachines");

const driver = crossProcessDriver();
const namespace = exampleNamespace("examples-fly-machines");
const opened: BunJobs[] = [];

/** The stand-in's Machines: a pool of two, stopped. */
const machines = new Map<
  string,
  { state: string; services: unknown[]; lease?: string; config?: unknown }
>([
  ["148ed193b95389", { state: "stopped", services: [] }],
  ["e784a1b2c3d4e5", { state: "stopped", services: [{ internal_port: 8080 }] }],
]);
/** Every call the stand-in received, as `METHOD /path`. */
const calls: string[] = [];

/** How the stand-in answers the next creates, in order; empty answers normally. */
const createAnswers: ("quota" | "throttled" | "capacity")[] = [];

// A stand-in for Fly's Machines API.
const fly = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    calls.push(`${request.method} ${pathname}`);
    if (request.headers.get("authorization") !== "Bearer placeholder-token") {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    const base = "/v1/apps/jobs-workers";
    if (pathname === base) return Response.json({ name: "jobs-workers" });
    if (pathname === `${base}/machines`) {
      if (request.method === "POST") {
        // How the next create is answered: Fly's own statuses.
        const answer = createAnswers.shift();
        if (answer === "quota") {
          return Response.json({ error: "payment required" }, { status: 402 });
        }
        if (answer === "throttled") {
          return Response.json(
            { error: "rate limited" },
            { status: 429, headers: { "retry-after": "7" } },
          );
        }
        if (answer === "capacity") {
          return Response.json(
            { error: "insufficient resources to create new machine" },
            { status: 412 },
          );
        }
        const body = (await request.json()) as { config: unknown };
        const id = `c${machines.size}0000000000000`;
        machines.set(id, {
          state: "created",
          services: [],
          config: body.config,
        });
        return Response.json({ id, state: "created" });
      }
      return Response.json(
        [...machines].map(([id, one]) => ({
          id,
          state: one.state,
          config: { services: one.services },
        })),
      );
    }
    const match = /^\/v1\/apps\/jobs-workers\/machines\/(\w+)(\/\w+)?$/.exec(
      pathname,
    );
    const machine = match === null ? undefined : machines.get(match[1]);
    if (machine === undefined) {
      return Response.json({ error: "not found" }, { status: 404 });
    }
    const nonce = request.headers.get("fly-machine-lease-nonce");
    switch (`${request.method} ${match![2] ?? ""}`) {
      case "GET ":
        return Response.json({ id: match![1], state: machine.state });
      case "POST /lease":
        if (machine.lease !== undefined) {
          return Response.json({ error: "lease held" }, { status: 409 });
        }
        machine.lease = crypto.randomUUID();
        return Response.json(
          { status: "success", data: { nonce: machine.lease } },
          { status: 201 },
        );
      case "DELETE /lease":
        if (nonce === machine.lease) machine.lease = undefined;
        return Response.json({ status: "success" });
      case "POST /start":
        if (nonce !== machine.lease) {
          return Response.json({ error: "lease nonce" }, { status: 412 });
        }
        machine.state = "started";
        return Response.json({ previous_state: "stopped" });
      default:
        return Response.json({ error: "not found" }, { status: 404 });
    }
  },
});

/** The stand-in's origin and the placeholder token. */
const ACCESS = {
  app: "jobs-workers",
  token: "placeholder-token",
  endpoint: `http://127.0.0.1:${fly.port}`,
};
/** The pool, in the order it is tried. */
const POOL = ["148ed193b95389", "e784a1b2c3d4e5"];

/** A producer whose queue `emails` summons with `summoner`; no trigger runs on its own. */
function producer(
  label: string,
  summoner: ReturnType<typeof flyMachines>,
  env: Record<string, string> = {},
): BunJobs {
  const jobs = new BunJobs({
    namespace: `${namespace}-${label}`,
    driver,
    logger: noopLogger,
    summon: {
      emails: {
        summoner,
        env,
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
  step("1. A waiting job wakes the first stopped Machine, under a lease");
  const wake = producer("wake", flyMachines({ ...ACCESS, machines: POOL }));
  checkEqual("the attempt started", await summonOnce(wake), "started");
  show("calls", calls);
  checkEqual("list, lease, read under the lease, start, release", calls, [
    "GET /v1/apps/jobs-workers/machines",
    "POST /v1/apps/jobs-workers/machines/148ed193b95389/lease",
    "GET /v1/apps/jobs-workers/machines/148ed193b95389",
    "POST /v1/apps/jobs-workers/machines/148ed193b95389/start",
    "DELETE /v1/apps/jobs-workers/machines/148ed193b95389/lease",
  ]);
  checkEqual("the Machine is started", machines.get(POOL[0])?.state, "started");
  check("its lease is released", machines.get(POOL[0])?.lease === undefined);

  step("2. A policy with env is refused when the controller is built");
  await checkRejects(
    "env on a wake pool",
    () =>
      producer("env", flyMachines({ ...ACCESS, machines: POOL }), {
        APP_ENV: "staging",
      }),
    {
      name: "ConfigError",
      message:
        /^The summoner refused this policy: a pool Machine's environment is fixed when it is created/,
    },
  );

  step('3. "create" mode: a Machine per unit, the arguments after init.cmd');
  const create = producer(
    "create",
    flyMachines({
      ...ACCESS,
      mode: "create",
      config: {
        image: "registry.fly.io/jobs-workers:latest",
        init: { cmd: ["bun", "worker.ts"] },
      },
    }),
  );
  checkEqual("the attempt started", await summonOnce(create), "started");
  const created = [...machines.values()].at(-1)?.config as {
    init: { cmd: string[] };
    auto_destroy: boolean;
  };
  show("init.cmd", created.init.cmd.slice(0, 4));
  checkEqual("the worker's command comes first", created.init.cmd.slice(0, 2), [
    "bun",
    "worker.ts",
  ]);
  check(
    "then the summon arguments",
    created.init.cmd.some((arg) => arg.startsWith("--bun-jobs-summon-id=")),
  );
  checkEqual("auto_destroy is set", created.auto_destroy, true);

  step("4. validate() warns about a pool Machine with services");
  const checks = await flyMachines({ ...ACCESS, machines: POOL }).validate();
  show("checks", checks);
  checkEqual(
    "the token and the pool pass, the services warn",
    checks.map((one) => `${one.id}:${one.status}`),
    ["token:pass", "machines:pass", "services:warn"],
  );

  step("5. Fly's refusals of a create: quota, throttled, no room");
  /** The create-mode summoner, against the stand-in. */
  const creator = () =>
    flyMachines({
      ...ACCESS,
      mode: "create",
      config: {
        image: "registry.fly.io/jobs-workers:latest",
        init: { cmd: ["bun", "worker.ts"] },
      },
    });
  createAnswers.push("quota");
  const spent = producer("quota", creator());
  checkEqual(
    "a 402 is a quota: unavailable",
    await summonOnce(spent),
    "unavailable",
  );
  checkEqual(
    "its detail is the kind's code",
    (await spent.summonController("emails").status()).last?.detail,
    "PROVIDER_QUOTA",
  );
  checkEqual(
    "and counted toward the circuit",
    (await spent.summonController("emails").status()).failures,
    1,
  );
  createAnswers.push("throttled");
  const busy = producer("throttled", creator());
  checkEqual(
    "a 429 is throttled: unavailable",
    await summonOnce(busy),
    "unavailable",
  );
  const throttled = await busy.summonController("emails").status();
  checkEqual("never counted toward the circuit", throttled.failures, 0);
  check(
    "the next check waits out Retry-After's 7 s",
    (throttled.backoffUntil ?? 0) - Date.now() > 6_000,
  );
  createAnswers.push("capacity");
  const full = producer("capacity", creator());
  checkEqual(
    "no room for the Machine: unavailable",
    await summonOnce(full),
    "unavailable",
  );
  checkEqual(
    "with Fly's reason",
    (await full.summonController("emails").status()).last?.detail,
    "Fly has no room for the Machine",
  );

  step("6. stop_config sets the shutdown grace the summoner declares");
  const graced = flyMachines({
    ...ACCESS,
    mode: "create",
    config: {
      image: "registry.fly.io/jobs-workers:latest",
      init: { cmd: ["bun", "worker.ts"] },
      stop_config: { signal: "SIGINT", timeout: 120_000_000_000 },
    },
  });
  checkEqual(
    "SIGINT, with 120 s of grace",
    {
      signal: graced.summon.capabilities.shutdown?.signal,
      graceMs: graced.summon.capabilities.shutdown?.graceMs,
    },
    { signal: "SIGINT", graceMs: 120_000 },
  );
  await checkRejects(
    "a grace over 300 s is refused",
    () =>
      flyMachines({
        ...ACCESS,
        mode: "create",
        config: {
          image: "registry.fly.io/jobs-workers:latest",
          init: { cmd: ["bun", "worker.ts"] },
          stop_config: { timeout: 301_000_000_000 },
        },
      }),
    { message: /stop_config\.timeout must be whole milliseconds/ },
  );

  step("7. What it declares: a Firecracker microVM, not one per job");
  checkEqual(
    "isolation",
    flyMachines({ ...ACCESS, machines: POOL }).summon.capabilities.isolation,
    { boundary: "microvm", perJob: false, egress: "open" },
  );
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await fly.stop(true);
}

summary();
