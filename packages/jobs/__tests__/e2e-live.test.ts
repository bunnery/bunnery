import type { LiveEnv } from "../e2e/plan";
import type {
  ProviderCallContext,
  SummonFacet,
  UnitStatus,
} from "../lib/provider/index";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../e2e/live";
import {
  liveRedactor,
  parseArgs,
  planRun,
  SECTIONS,
  secretNames,
} from "../e2e/plan";
import { recording, StartedRegistry, stopEverything } from "../e2e/run";
import { ecsRunTask } from "../lib/providers/aws";

/**
 * The live checks' script (`e2e/live.ts`), without an account: its dry run,
 * every refusal, its redaction and the end-of-run cleanup, over fakes. No
 * test here sets a real credential: the secrets are placeholders, and a
 * trapped `fetch` proves nothing is called.
 */

/** A placeholder for every secret, long enough for the redactor to match. */
const PLACEHOLDER = "placeholder-not-a-credential";

/** Every setting every section names, set: secrets to placeholders, the rest to examples. */
function fullEnv(): Record<string, string> {
  const env: Record<string, string> = {
    LIVE_DRIVER_URL: `rediss://user:${PLACEHOLDER}@db.example.com:6380`,
  };
  for (const section of SECTIONS) {
    for (const setting of section.settings) {
      env[setting.name] = setting.secret
        ? `${PLACEHOLDER}-${setting.name.toLowerCase()}`
        : `example-${setting.name.toLowerCase()}`;
    }
  }
  return env;
}

/** Runs the CLI in process, its lines collected. */
async function cli(
  argv: string[],
  env: LiveEnv,
  noEnvFile = true,
): Promise<{ code: number; lines: string[]; text: string }> {
  const lines: string[] = [];
  const code = await main(
    argv,
    env,
    { out: (text) => lines.push(text) },
    { noEnvFile, signal: new AbortController().signal },
  );
  return { code, lines, text: lines.join("\n") };
}

/** The real `fetch`, put back after each test. */
const realFetch = globalThis.fetch;
/** Every call a test's trapped `fetch` saw. */
let fetched: string[] = [];

/** Replaces `fetch` with one that records and refuses, so a test proves nothing was called. */
function trapFetch(): void {
  fetched = [];
  const trap: typeof fetch = Object.assign(
    async (input: string | URL | Request): Promise<Response> => {
      fetched.push(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      throw new Error("the live script must not call anything here");
    },
    { preconnect: realFetch.preconnect },
  );
  globalThis.fetch = trap;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the live script's command line", () => {
  it("defaults to every configured section, a real run and a $1 budget", () => {
    expect(parseArgs([])).toEqual({
      only: undefined,
      dryRun: false,
      budgetUsd: 1,
      help: false,
    });
    expect(
      parseArgs(["--only", "ecs,fly", "--dry-run", "--budget=0.5"]),
    ).toEqual({
      only: ["ecs", "fly"],
      dryRun: true,
      budgetUsd: 0.5,
      help: false,
    });
  });

  it("refuses what it does not know, before anything", async () => {
    trapFetch();
    for (const [argv, said] of [
      [["--only", "heroku"], 'unknown section "heroku"'],
      [["--only", ""], "--only needs at least one section"],
      [["--budget", "-1"], "--budget must be an amount"],
      [["--budget", "lots"], "--budget must be an amount"],
      [["--budget"], "--budget needs a value"],
      [["--force"], 'unknown argument "--force"'],
    ] as const) {
      const run = await cli([...argv], fullEnv());
      expect(run.code, argv.join(" ")).toBe(2);
      expect(run.text).toContain(said);
    }
    expect(fetched).toEqual([]);
  });
});

describe("the dry run", () => {
  it("prints every section's calls and bound, calls nothing, and shows no secret", async () => {
    trapFetch();
    const env = fullEnv();
    const run = await cli(["--dry-run"], env, false);
    expect(run.code).toBe(0);
    expect(run.lines[0]).toBe("dry run: nothing is called");
    for (const section of SECTIONS) {
      expect(run.text).toContain(`== ${section.id}: ${section.title} (runs)`);
      for (const call of section.calls) {
        expect(run.text).toContain(call);
      }
    }
    expect(run.text).toContain(
      "plan: 8 section(s) (ecs, lambda, fly, cloud-run, cloud-run-pool, aca, render, ssh), up to $0.23",
    );
    expect(run.text).toContain("within --budget");
    // Secrets are shown only as set, and redacted wherever they could appear.
    expect(run.text).not.toContain(PLACEHOLDER);
    expect(run.text).toContain("AWS_SECRET_ACCESS_KEY is set");
    expect(run.text).toContain("LIVE_ECS_CLUSTER=example-live_ecs_cluster");
    expect(fetched).toEqual([]);
  });

  it("names what a section lacks, with no credential set at all", async () => {
    trapFetch();
    const run = await cli(["--dry-run", "--only", "ecs"], {
      AWS_REGION: "eu-west-1",
      LIVE_ECS_CLUSTER: "jobs",
    });
    expect(run.code).toBe(2);
    expect(run.text).toContain(
      "refused: ecs is not configured: set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, LIVE_ECS_TASK_DEFINITION, LIVE_ECS_SUBNET, LIVE_ECS_SECURITY_GROUP",
    );
    expect(run.text).toContain("AWS_ACCESS_KEY_ID is missing");
    expect(run.text).toContain("AWS_SESSION_TOKEN is missing (optional)");
    expect(fetched).toEqual([]);
  });

  it("with nothing set, says so and refuses", async () => {
    const run = await cli(["--dry-run"], {});
    expect(run.code).toBe(2);
    expect(run.text).toContain("refused: no section is configured");
    expect(run.text).toContain("driver: LIVE_DRIVER_URL is missing");
  });
});

describe("the refusals of a real run, before any call", () => {
  it("refuses a plan over --budget", async () => {
    trapFetch();
    const run = await cli(["--budget", "0.2"], fullEnv());
    expect(run.code).toBe(2);
    expect(run.text).toContain(
      "refused: the plan may cost up to $0.23, over --budget $0.20",
    );
    // SSH alone costs nothing beyond the host: within any budget.
    expect(
      planRun(parseArgs(["--only", "ssh", "--budget", "0"]), fullEnv(), {
        noEnvFile: true,
      }).refusals,
    ).toEqual([]);
    expect(fetched).toEqual([]);
  });

  it("refuses a run Bun could have given a .env file", async () => {
    trapFetch();
    const run = await cli([], fullEnv(), false);
    expect(run.code).toBe(2);
    // Whole, through the redactor: its wording must not read as a credential.
    expect(run.text).toContain(
      "refused: run it as `bun --no-env-file e2e/live.ts`, so that no .env file can supply a credential; only what you export for this run is read",
    );
    expect(fetched).toEqual([]);
  });

  it("refuses a driver the cloud would reach without TLS", () => {
    const refused = (url: string | undefined) =>
      planRun(
        parseArgs(["--only", "ssh"]),
        { ...fullEnv(), LIVE_DRIVER_URL: url },
        { noEnvFile: true },
      ).refusals;
    expect(refused(undefined)).toEqual([
      expect.stringContaining("LIVE_DRIVER_URL is not set"),
    ]);
    expect(refused("redis://db.example.com:6379")).toEqual([
      expect.stringContaining(
        "must be postgres:// (with sslmode=require) or rediss://",
      ),
    ]);
    expect(refused("postgres://db.example.com/jobs")).toEqual([
      expect.stringContaining("add sslmode=require"),
    ]);
    expect(refused("postgres://db.example.com/jobs?sslmode=require")).toEqual(
      [],
    );
    expect(refused("rediss://db.example.com:6380")).toEqual([]);
  });

  it("refuses a section named by --only that is not configured", async () => {
    trapFetch();
    const env: Record<string, string> = fullEnv();
    delete env.FLY_API_TOKEN;
    const run = await cli(["--only", "fly"], env);
    expect(run.code).toBe(2);
    expect(run.text).toContain(
      "refused: fly is not configured: set FLY_API_TOKEN",
    );
    expect(fetched).toEqual([]);
  });

  it("without --only, runs only the configured sections", () => {
    const env: Record<string, string> = fullEnv();
    delete env.RENDER_API_KEY;
    const plan = planRun(parseArgs([]), env, { noEnvFile: true });
    expect(plan.running.map((one) => one.section.id)).not.toContain("render");
    expect(plan.running).toHaveLength(7);
    expect(plan.refusals).toEqual([]);
  });
});

describe("the live script's redaction", () => {
  it("sends every line it prints through the redactor", async () => {
    const env = fullEnv();
    const token = env.FLY_API_TOKEN;
    // A secret pasted where a section name goes is echoed in the refusal.
    const run = await cli(["--only", token], env);
    expect(run.code).toBe(2);
    expect(run.text).toContain('refused: --only: unknown section "[REDACTED]"');
    expect(run.text).not.toContain(token);
  });

  it("removes every secret setting's value, tokens and AWS account ids", () => {
    const env = fullEnv();
    const redact = liveRedactor(env);
    for (const name of secretNames()) {
      const value = env[name];
      expect(redact(`a line with ${value} in it`)).not.toContain(value);
    }
    expect(
      redact("arn:aws:ecs:eu-west-1:123456789012:task/jobs/0f1e2d3c"),
    ).toBe("arn:aws:ecs:eu-west-1:[account]:task/jobs/0f1e2d3c");
    expect(redact("account 123456789012 ok")).toBe("account [account] ok");
    expect(redact("authorization: Bearer abcdefghijklmnop")).not.toContain(
      "abcdefghijklmnop",
    );
    // A negative control: a value that is not a secret setting's stays.
    expect(redact("cluster example-live_ecs_cluster")).toBe(
      "cluster example-live_ecs_cluster",
    );
  });
});

/** A fake facet: what `status()` answers, and what was cancelled or released. */
function fakeFacet(
  states: Record<string, UnitStatus["state"]>,
  options: { cancel?: boolean; style?: "launch" | "scale" } = {},
) {
  const cancelled: string[][] = [];
  const released: number[] = [];
  const capabilities: SummonFacet["capabilities"] = {
    style: options.style ?? "launch",
    dedupe: { kind: "none" },
    passes: "argv",
    bootBudgetMs: 60_000,
    shutdown: { signal: "SIGTERM", graceMs: 10_000 },
    maxLifetimeMs: null,
    enforcesLifetime: false,
  };
  const facet: SummonFacet = {
    capabilities,
    summon: async () => ({ status: "started", handles: ["unit-a", "unit-b"] }),
    status: async (handles) =>
      handles.map((handle) => ({ handle, state: states[handle] ?? "unknown" })),
    ...(options.cancel === false
      ? {}
      : {
          cancel: async (handles: readonly string[]) => {
            cancelled.push([...handles]);
          },
        }),
    ...(options.style === "scale"
      ? {
          release: async (request: { target: number }) => {
            released.push(request.target);
          },
        }
      : {}),
  };
  return { facet, cancelled, released };
}

/** A provider call's context for the fakes. */
const CALL: ProviderCallContext = {
  signal: new AbortController().signal,
  logger: noopLogger,
  fetch: realFetch,
  now: () => Date.now(),
};

describe("the end of a live run", () => {
  it("stops only what is still pending or running, and lists what it cannot stop", async () => {
    const lines: string[] = [];
    const out = { line: (text: string) => lines.push(text) };
    const registry = new StartedRegistry();
    const stoppable = fakeFacet({ a1: "running", a2: "exited", a3: "pending" });
    const stuck = fakeFacet({ b1: "running" }, { cancel: false });
    registry.add(stoppable.facet, ["a1", "a2", "a3"], "x/single-1");
    registry.add(stuck.facet, ["b1"], "y/single-1");
    const left = await stopEverything(registry, out);
    expect(stoppable.cancelled).toEqual([["a1", "a3"]]);
    expect(left).toEqual(["b1: the provider cannot stop it"]);
    expect(lines).toContain("   stopped: a1, a3");
  });

  it("negative control: nothing still running is nothing stopped", async () => {
    const registry = new StartedRegistry();
    const done = fakeFacet({ a1: "exited", a2: "failed" });
    registry.add(done.facet, ["a1", "a2"], "x/single-1");
    expect(await stopEverything(registry, { line: () => {} })).toEqual([]);
    expect(done.cancelled).toEqual([]);
  });

  it("records what a summon started, and sets a scale-style unit back to zero", async () => {
    const registry = new StartedRegistry();
    const launch = fakeFacet({});
    const pool = fakeFacet({}, { style: "scale" });
    const base = ecsRunTask({
      region: "eu-west-1",
      cluster: "jobs",
      taskDefinition: "jobs-worker:1",
      container: "worker",
      subnets: ["subnet-0abc"],
      securityGroups: ["sg-0abc"],
      credentials: {
        accessKeyId: "AKIDEXAMPLEPLACEHOLDER",
        secretAccessKey: PLACEHOLDER,
      },
    });
    const request = {
      id: "attempt-1",
      namespace: "ns",
      queue: "q",
      dedupeKey: "attempt-1",
      count: 1,
      target: 1,
      demand: {
        at: 0,
        paused: false,
        waiting: 1,
        outstanding: 1,
        capped: false,
        exact: true,
        dueNow: 1,
        stalled: 0,
        active: 0,
        workers: 0,
        nextDueAt: null,
        demand: 1,
      },
      reason: "manual" as const,
      env: {},
      argv: [],
      maxLifetimeMs: 60_000,
    };
    await recording(
      { ...base, summon: launch.facet },
      registry,
      () => "l",
    ).summon.summon(request, CALL);
    await recording(
      { ...base, summon: pool.facet },
      registry,
      () => "p",
    ).summon.summon(request, CALL);
    expect(registry.units.map((unit) => [unit.handle, unit.where])).toEqual([
      ["unit-a", "l"],
      ["unit-b", "l"],
    ]);
    expect(registry.scaled).toHaveLength(1);
    await stopEverything(registry, { line: () => {} });
    expect(pool.released).toEqual([0]);
  });
});

describe("the live script's files", () => {
  const root = join(import.meta.dir, "..");

  it("is not published", () => {
    const manifest: { files: string[] } = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );
    expect(manifest.files.some((entry) => entry.startsWith("e2e"))).toBe(false);
  });

  it("gives the platforms a worker that imports only the package and node:*", () => {
    const source = readFileSync(join(root, "e2e", "worker.ts"), "utf8");
    const specifiers = [...source.matchAll(/from "([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(
        specifier === "@bunnery/jobs" || specifier?.startsWith("node:"),
        `${specifier}`,
      ).toBe(true);
    }
  });

  it("reads no .env file, and names every setting in its README", () => {
    const sources = ["live.ts", "plan.ts", "run.ts", "worker.ts"].map((file) =>
      readFileSync(join(root, "e2e", file), "utf8"),
    );
    for (const source of sources) {
      expect(source).not.toMatch(
        /(?:Bun\.file|readFileSync|readFile)\([^)]*\.env|dotenv|--env-file=/,
      );
    }
    const readme = readFileSync(join(root, "e2e", "README.md"), "utf8");
    for (const name of [
      "LIVE_DRIVER_URL",
      ...SECTIONS.flatMap((section) => section.settings.map((one) => one.name)),
    ]) {
      expect(readme, name).toContain(`\`${name}\``);
    }
  });
});
