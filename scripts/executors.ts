/**
 * Builds and runs the reference remote executors in `executors/<lang>/`
 * under @bunnery/jobs' conformance checks, one language at a time.
 *
 *   bun scripts/executors.ts                 every language whose tools are found
 *   bun scripts/executors.ts --list          each language, its tools, found or not
 *   bun scripts/executors.ts --only rust     just these (repeatable, or a comma list)
 *   bun scripts/executors.ts --require node  a missing tool for these exits 1 (or `all`)
 *
 * Each language is `bun test __tests__/remote/remote-polyglot.test.ts` in
 * `packages/jobs` with `BUN_JOBS_TEST_EXECUTORS=<lang>`, which builds it from
 * its `executor.json` and runs every check against it. A language whose tool
 * is not on `PATH` runs in its manifest's `docker` image instead, when it has
 * one and `docker` is on `PATH`; otherwise it prints
 * `SKIP <lang>: <tool> not found and no docker` (`… not found` for a
 * manifest without an image) and fails the run only under `--require`. The
 * exit status is the worst of the languages'.
 *
 * Heavy (the builds use several cores): run it through the heavy-run wrapper.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/** A tool a language needs, from its manifest. */
export interface ManifestTool {
  /** The command looked up on `PATH`. */
  name: string;
  /** The command that prints its version, run by `--list`. */
  version?: string[];
}

/** One `executors/<lang>/executor.json`. */
export interface ExecutorManifest {
  /** The language, as its folder is named. */
  lang: string;
  /** What it needs on `PATH`. */
  tools: ManifestTool[];
  /** Commands run in its folder before it starts. */
  build: string[][];
  /** The command that starts it. */
  run: string[];
  /** The bindings it serves. */
  bindings: string[];
  /** Where its tools are not on `PATH`: the same build and run, in an image. */
  docker?: {
    /** The image, by tag. */
    image: string;
    /** Variables set inside the container. */
    env?: Record<string, string>;
    /** Commands run in its folder, mounted at `/work`. */
    build: string[][];
    /** The command that starts it. */
    run: string[];
  };
}

/** What the command line asked for. */
export interface ExecutorsArgs {
  /** `--list`: describe, run nothing. */
  list: boolean;
  /** `--only`: the languages chosen; empty for all. */
  only: string[];
  /** `--require`: the languages whose missing tool fails the run; `["all"]` for every one. */
  require: string[];
}

/** Reads the arguments; throws on one it does not know. */
export function parseArgs(argv: readonly string[]): ExecutorsArgs {
  const args: ExecutorsArgs = { list: false, only: [], require: [] };
  const split = (value: string | undefined, flag: string): string[] => {
    if (value === undefined || value === "" || value.startsWith("--")) {
      throw new Error(`${flag} needs a language`);
    }
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const [flag, inline] = arg.includes("=")
      ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]
      : [arg, undefined];
    if (flag === "--list") {
      args.list = true;
    } else if (flag === "--only" || flag === "--require") {
      const value = inline ?? argv[(index += 1)];
      (flag === "--only" ? args.only : args.require).push(
        ...split(value, flag),
      );
    } else {
      throw new Error(
        `Unknown argument ${JSON.stringify(arg)}: use --list, --only <lang> or --require <lang>`,
      );
    }
  }
  return args;
}

/** Every language under `dir` with an `executor.json`, sorted by name. */
export function loadManifests(dir: string): ExecutorManifest[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        existsSync(join(dir, entry.name, "executor.json")),
    )
    .map((entry) => {
      const manifest = JSON.parse(
        readFileSync(join(dir, entry.name, "executor.json"), "utf8"),
      ) as ExecutorManifest;
      if (manifest.lang !== entry.name) {
        throw new Error(
          `executors/${entry.name}/executor.json names lang ${JSON.stringify(manifest.lang)}`,
        );
      }
      return manifest;
    })
    .sort((a, b) => a.lang.localeCompare(b.lang));
}

/** What the script needs from the machine, replaceable in its tests. */
export interface ExecutorsHost {
  /** The `executors/` folder. */
  dir: string;
  /** Finds a command on `PATH`: its path, or `null`. */
  which: (name: string) => string | null;
  /** Runs a command, returning its exit code and output (for versions). */
  capture: (command: string[]) => Promise<{ code: number; out: string }>;
  /** Runs one language's conformance; resolves with its exit code. */
  runLanguage: (lang: string) => Promise<number>;
  /** Where lines go. */
  print: (line: string) => void;
}

/** Runs the script; resolves with its exit code. */
export async function runExecutors(
  argv: readonly string[],
  host: ExecutorsHost,
): Promise<number> {
  let args: ExecutorsArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    host.print((error as Error).message);
    return 2;
  }
  const manifests = loadManifests(host.dir);
  const known = new Set(manifests.map((manifest) => manifest.lang));
  const named = [
    ...args.only,
    ...args.require.filter((lang) => lang !== "all"),
  ];
  const unknown = named.filter((lang) => !known.has(lang));
  if (unknown.length > 0) {
    host.print(
      `No executor for ${unknown.join(", ")}: executors/ holds ${[...known].join(", ") || "none"}`,
    );
    return 2;
  }
  const chosen =
    args.only.length === 0
      ? manifests
      : manifests.filter((manifest) => args.only.includes(manifest.lang));
  const required = (lang: string) =>
    args.require.includes("all") || args.require.includes(lang);
  const missingOf = (manifest: ExecutorManifest) =>
    manifest.tools.find((tool) => host.which(tool.name) === null)?.name;
  const docker = host.which("docker") !== null;

  if (args.list) {
    for (const manifest of chosen) {
      host.print(`${manifest.lang} (${manifest.bindings.join(", ")})`);
      if (manifest.docker !== undefined) {
        host.print(
          `  docker: ${manifest.docker.image}, used when a tool is not found (docker ${docker ? "found" : "not found"})`,
        );
      }
      for (const tool of manifest.tools) {
        if (host.which(tool.name) === null) {
          host.print(`  ${tool.name}: not found`);
          continue;
        }
        let version = "found";
        if (tool.version !== undefined) {
          const { code, out } = await host.capture(tool.version);
          version =
            code === 0
              ? (
                  out.split("\n").find((line) => line.trim() !== "") ?? ""
                ).trim()
              : `found, but ${tool.version.join(" ")} exited ${code}`;
        }
        host.print(`  ${tool.name}: ${version}`);
      }
    }
    return 0;
  }

  let worst = 0;
  const summary: string[] = [];
  for (const manifest of chosen) {
    const missing = missingOf(manifest);
    const inDocker =
      missing !== undefined && manifest.docker !== undefined && docker;
    if (missing !== undefined && !inDocker) {
      const why = `${missing} not found${manifest.docker === undefined ? "" : " and no docker"}`;
      host.print(`SKIP ${manifest.lang}: ${why}`);
      summary.push(
        `${manifest.lang}: skipped (${why})${required(manifest.lang) ? ", required" : ""}`,
      );
      if (required(manifest.lang)) {
        worst = Math.max(worst, 1);
      }
      continue;
    }
    const where = inDocker ? ` in docker (${manifest.docker!.image})` : "";
    host.print(`RUN ${manifest.lang}${where}`);
    const code = await host.runLanguage(manifest.lang);
    summary.push(
      `${manifest.lang}${where}: ${code === 0 ? "pass" : `fail (exit ${code})`}`,
    );
    worst = Math.max(worst, code);
  }
  host.print("");
  for (const line of summary) {
    host.print(line);
  }
  return worst;
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const host: ExecutorsHost = {
    dir: join(root, "executors"),
    which: (name) => Bun.which(name),
    capture: async (command) => {
      const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      // Java prints its version on stderr.
      return { code, out: out.trim() === "" ? err : out };
    },
    runLanguage: async (lang) => {
      const proc = Bun.spawn(
        [
          process.execPath,
          "test",
          "--timeout=60000",
          "__tests__/remote/remote-polyglot.test.ts",
          // The language's checks alone: the TypeScript reference's run
          // belongs to @bunnery/jobs' own suite.
          "--test-name-pattern",
          `^remote executor conformance: ${lang} `,
        ],
        {
          cwd: join(root, "packages", "jobs"),
          env: { ...process.env, BUN_JOBS_TEST_EXECUTORS: lang },
          stdout: "inherit",
          stderr: "inherit",
        },
      );
      return await proc.exited;
    },
    print: (line) => console.log(line),
  };
  process.exit(await runExecutors(process.argv.slice(2), host));
}
