import type { LiveEnv, Setting } from "../e2e/plan";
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
  DRIVER_SETTING,
  envTemplate,
  liveRedactor,
  parseArgs,
  planRun,
  SECTIONS,
  secretNames,
  usage,
} from "../e2e/plan";
import {
  poolStaticArgs,
  recording,
  StartedRegistry,
  stopEverything,
} from "../e2e/run";
import { BunJobs } from "../lib/index";
import { cloudRunWorkerPool } from "../lib/providers/google";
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
      envTemplate: false,
    });
    expect(
      parseArgs(["--only", "ecs,fly", "--dry-run", "--budget=0.5"]),
    ).toEqual({
      only: ["ecs", "fly"],
      dryRun: true,
      budgetUsd: 0.5,
      help: false,
      envTemplate: false,
    });
    expect(parseArgs(["--env-template", "--only", "ssh"])).toMatchObject({
      only: ["ssh"],
      envTemplate: true,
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

/** Every setting the script reads, the driver's first, each once. */
const ALL_SETTINGS = [
  DRIVER_SETTING,
  ...new Map(
    SECTIONS.flatMap((section) => section.settings).map((one) => [
      one.name,
      one,
    ]),
  ).values(),
];

/** The template's `export NAME=value` lines, as name and value, in order. */
function exportsOf(text: string): [string, string][] {
  return [...text.matchAll(/^export ([A-Z][A-Z0-9_]*)=(.*)$/gm)].map(
    (match) => [match[1] ?? "", match[2] ?? ""],
  );
}

/** The names an `export` list holds more than once. */
function repeated(exports: readonly [string, string][]): string[] {
  const names = exports.map(([name]) => name);
  return names.filter((name, index) => names.indexOf(name) !== index);
}

/** What bash makes of a template: its syntax check, then each setting's value once loaded. */
function loaded(text: string): { syntax: number; values: Map<string, string> } {
  const syntax = Bun.spawnSync(["bash", "-n"], {
    stdin: new TextEncoder().encode(text),
    stderr: "ignore",
  }).exitCode;
  const names = ALL_SETTINGS.map((one) => one.name);
  const run = Bun.spawnSync(
    [
      "bash",
      "-c",
      `set -a; . /dev/stdin; set +a; for name in ${names.join(" ")}; do printf '%s=%s\\n' "$name" "\${!name-<unset>}"; done`,
    ],
    {
      stdin: new TextEncoder().encode(text),
      env: { PATH: Bun.env.PATH ?? "" },
    },
  );
  const values = new Map<string, string>();
  for (const line of run.stdout.toString().split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) {
      values.set(line.slice(0, at), line.slice(at + 1));
    }
  }
  return { syntax, values };
}

/** What a setting lacks for `--help`, the template and the README: an empty text, a missing example or default. */
function settingProblems(setting: Setting): string[] {
  const problems: string[] = [];
  for (const [field, value] of [
    ["about", setting.about],
    ["format", setting.format],
    ["howToGet", setting.howToGet],
  ] as const) {
    if (value.trim() === "") {
      problems.push(`${setting.name}: no ${field}`);
    }
  }
  if (!setting.secret && (setting.example ?? "").trim() === "") {
    problems.push(`${setting.name}: no example`);
  }
  if (setting.secret && setting.example !== undefined) {
    problems.push(`${setting.name}: a secret with an example`);
  }
  if (!setting.required && (setting.unset ?? "").trim() === "") {
    problems.push(`${setting.name}: optional, but no word on what unset does`);
  }
  return problems;
}

/**
 * The settings the README's "Getting each setting" does not name in its
 * section's subsection (`### The driver`, `### ecs`, …).
 */
function unexplained(readme: string): string[] {
  const start = readme.indexOf("\n## Getting each setting\n");
  if (start < 0) {
    return ['the README has no "Getting each setting" section'];
  }
  const rest = readme.slice(start + 1);
  const end = rest.indexOf("\n## ", 1);
  const part = end < 0 ? rest : rest.slice(0, end);
  const subsection = (heading: string): string => {
    const at = part.indexOf(`\n### ${heading}\n`);
    if (at < 0) {
      return "";
    }
    const after = part.slice(at + 1);
    const next = after.indexOf("\n### ", 1);
    return next < 0 ? after : after.slice(0, next);
  };
  const problems: string[] = [];
  const driver = subsection("The driver");
  if (!driver.includes(`\`${DRIVER_SETTING.name}\``)) {
    problems.push(`driver: ${DRIVER_SETTING.name}`);
  }
  for (const section of SECTIONS) {
    const text = subsection(`\`${section.id}\``);
    for (const one of section.settings) {
      if (!text.includes(`\`${one.name}\``)) {
        problems.push(`${section.id}: ${one.name}`);
      }
    }
  }
  return problems;
}

describe("--env-template", () => {
  it("prints a template bash reads, each setting once, every value blank, calling nothing", async () => {
    trapFetch();
    const run = await cli(["--env-template"], fullEnv(), false);
    expect(run.code).toBe(0);
    expect(fetched).toEqual([]);
    // Not even a secret set in this shell reaches it.
    expect(run.text).not.toContain(PLACEHOLDER);
    const exports = exportsOf(run.text);
    expect(exports.map(([name]) => name).sort()).toEqual(
      ALL_SETTINGS.map((one) => one.name).sort(),
    );
    expect(repeated(exports)).toEqual([]);
    expect(exports.filter(([, value]) => value !== "")).toEqual([]);
    const { syntax, values } = loaded(run.text);
    expect(syntax).toBe(0);
    for (const one of ALL_SETTINGS) {
      expect(values.get(one.name), one.name).toBe("");
    }
    // Negative controls: a broken line fails bash; a repeated key, a
    // filled-in secret and a second copy are each caught.
    expect(loaded(`${run.text}\nexport BROKEN="`).syntax).not.toBe(0);
    const filled = run.text.replace(
      "export AWS_SECRET_ACCESS_KEY=",
      "export AWS_SECRET_ACCESS_KEY=not-blank",
    );
    expect(loaded(filled).values.get("AWS_SECRET_ACCESS_KEY")).toBe(
      "not-blank",
    );
    expect(exportsOf(filled).filter(([, value]) => value !== "")).toEqual([
      ["AWS_SECRET_ACCESS_KEY", "not-blank"],
    ]);
    expect(repeated(exportsOf(`${run.text}\nexport AWS_REGION=`))).toEqual([
      "AWS_REGION",
    ]);
  });

  it("narrows to --only's sections and the driver, keeping a shared setting", async () => {
    const names = (text: string): string[] =>
      exportsOf(text).map(([name]) => name);
    const ssh = await cli(["--env-template", "--only", "ssh"], {});
    expect(ssh.code).toBe(0);
    expect(names(ssh.text)).toEqual([
      DRIVER_SETTING.name,
      ...(SECTIONS.find((one) => one.id === "ssh")?.settings ?? []).map(
        (one) => one.name,
      ),
    ]);
    // Lambda alone still lists the AWS settings ECS would have listed first.
    const lambda = await cli(["--env-template", "--only", "lambda"], {});
    expect(names(lambda.text)).toContain("AWS_SECRET_ACCESS_KEY");
    expect(names(lambda.text)).not.toContain("LIVE_ECS_CLUSTER");
    expect(lambda.text).toContain("Required for lambda.");
    // The negative control: without --only, ECS's settings are there.
    const all = await cli(["--env-template"], {});
    expect(names(all.text)).toContain("LIVE_ECS_CLUSTER");
    expect(all.text).toContain("Required for ecs, lambda.");
    const refused = await cli(["--env-template", "--only", "heroku"], {});
    expect(refused.code).toBe(2);
  });

  it("gives every setting how to get it, its format, an example or why there is none", () => {
    expect(ALL_SETTINGS.flatMap(settingProblems)).toEqual([]);
    const help = usage().join("\n");
    const template = envTemplate(undefined).join("\n");
    for (const one of ALL_SETTINGS) {
      expect(help, one.name).toContain(one.howToGet);
      expect(template, one.name).toContain(one.howToGet);
    }
    // The negative control: a setting with nothing to say is reported.
    expect(
      settingProblems({
        ...DRIVER_SETTING,
        name: "LIVE_EMPTY",
        howToGet: " ",
        secret: false,
        example: undefined,
        required: false,
        unset: undefined,
      }),
    ).toEqual([
      "LIVE_EMPTY: no howToGet",
      "LIVE_EMPTY: no example",
      "LIVE_EMPTY: optional, but no word on what unset does",
    ]);
  });

  it("is left whole by the redactor, which still hides a real credential", () => {
    const redact = liveRedactor({});
    for (const line of [...usage(), ...envTemplate(undefined)]) {
      expect(redact(line)).toBe(line);
    }
    // The negative controls: the old help line lost its first word, and a
    // credential written as NAME: value is still hidden.
    expect(
      redact(
        "    GOOGLE_APPLICATION_CREDENTIALS: the path of a service-account key file",
      ),
    ).toContain("[REDACTED] path");
    expect(
      redact("AWS_SECRET_ACCESS_KEY: abcdefghijklmnopqrstuvwxyz0123456789ABCD"),
    ).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789ABCD");
  });

  it("matches the README, which says how to get every setting in its section", () => {
    const readme = readFileSync(
      join(import.meta.dir, "..", "e2e", "README.md"),
      "utf8",
    );
    expect(unexplained(readme)).toEqual([]);
    expect(readme).toContain("--env-template");
    // The negative control: a setting missing from its subsection is reported.
    expect(
      unexplained(readme.replaceAll("`LIVE_SSH_BUN`", "`LIVE_SSH_BUNX`")),
    ).toContain("ssh: LIVE_SSH_BUN");
  });
});

describe("the worker pool's static arguments", () => {
  it("are printed by the dry run, before the pool exists, calling nothing", async () => {
    trapFetch();
    const run = await cli(["--dry-run", "--only", "cloud-run-pool"], {});
    expect(run.code).toBe(2);
    expect(fetched).toEqual([]);
    const line = run.lines.find((one) =>
      one.startsWith(
        "cloud-run-pool: deploy the pool with these static arguments: ",
      ),
    );
    expect(line).toContain("--bun-jobs-summon-namespace=bunnery-live-pool");
    expect(line).toContain("--bun-jobs-summon-lookup=1");
    expect(line).not.toContain("--bun-jobs-summon-id=");
    // The same arguments whatever the settings, as a fixed pool needs.
    expect(await poolStaticArgs()).toEqual(
      (line ?? "").split(": ").at(-1)?.split(" ") ?? [],
    );
    // The negative control: another section's dry run does not print them.
    const ssh = await cli(["--dry-run", "--only", "ssh"], {});
    expect(ssh.text).not.toContain("static arguments");
  });

  it("are read over a driver a summon takes, which the memory driver is not", () => {
    // Why the run does not read them over a memory driver: it is refused.
    expect(
      () =>
        new BunJobs({
          namespace: "bunnery-live-pool",
          driver: { type: "memory" },
          logger: noopLogger,
          summon: {
            "single-1": {
              summoner: cloudRunWorkerPool({
                project: "my-live-project",
                region: "europe-west1",
                workerPool: "bunnery-live-pool",
                maxInstances: 2,
              }),
            },
          },
        }),
    ).toThrow("memory driver cannot be shared");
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
