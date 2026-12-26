/**
 * The steps after the files are written: install the dependencies,
 * generate the typed client's map, and start a git repository. Each runs a
 * program by its argument list, with no shell, and only when it is found.
 */
import process from "node:process";

/** What a program did. */
export interface RunResult {
  /** Its exit code. */
  readonly code: number;
  /** What it wrote to standard output and standard error, in that order. */
  readonly output: string;
}

/** Runs a program in a directory; a test passes its own. */
export type Runner = (
  argv: readonly string[],
  cwd: string,
) => Promise<RunResult>;

/** How a step ended. */
export type StepOutcome = "done" | "skipped" | "failed";

/** A step's record, as `--json` reports it. */
export interface StepReport {
  /** The step's name. */
  readonly step: "install" | "client" | "git";
  /** How it ended. */
  readonly outcome: StepOutcome;
  /** Why it was skipped or failed, or what it did. */
  readonly detail: string;
}

/** The runner on `Bun.spawn`, with the agent variables that change tools' output removed. */
export const spawnRunner: Runner = async (argv, cwd) => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value !== undefined &&
      key !== "AGENT" &&
      key !== "CLAUDECODE" &&
      key !== "REPL_ID"
    )
      env[key] = value;
  }
  const proc = Bun.spawn([...argv], {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, output: stdout + stderr };
};

/** The last lines of a program's output, for a failure's report. */
export function tail(output: string, lines = 12): string {
  return output.trimEnd().split("\n").slice(-lines).join("\n");
}

/** The Bun running this command, to run the app's install and scripts with. */
export function bunPath(): string {
  return process.execPath;
}

/** Installs the app's dependencies. */
export async function install(
  directory: string,
  run: Runner,
): Promise<StepReport> {
  const result = await run([bunPath(), "install"], directory);
  return result.code === 0
    ? {
        step: "install",
        outcome: "done",
        detail: "Installed the dependencies.",
      }
    : {
        step: "install",
        outcome: "failed",
        detail: `bun install failed (exit ${result.code}):\n${tail(result.output)}\nFix what it reports, then run \`bun install\` and \`bun run gen:client\` in the app.`,
      };
}

/** Generates the typed client's map from the installed app's routes. */
export async function generateClient(
  directory: string,
  run: Runner,
): Promise<StepReport> {
  const result = await run([bunPath(), "run", "gen:client"], directory);
  return result.code === 0
    ? {
        step: "client",
        outcome: "done",
        detail: "Generated the typed client's map.",
      }
    : {
        step: "client",
        outcome: "failed",
        detail: `bun run gen:client failed (exit ${result.code}):\n${tail(result.output)}\nThe app keeps the map it was made with; run \`bun run gen:client\` once it is fixed.`,
      };
}

/**
 * Starts a git repository in the app, unless git is not installed or the
 * directory is already inside a repository. It makes no commit.
 */
export async function gitInit(
  directory: string,
  run: Runner,
  which: (name: string) => string | null = Bun.which,
): Promise<StepReport> {
  const git = which("git");
  if (git === null)
    return { step: "git", outcome: "skipped", detail: "git is not installed." };
  const inside = await run(
    [git, "rev-parse", "--is-inside-work-tree"],
    directory,
  );
  if (inside.code === 0 && inside.output.trim() === "true") {
    return {
      step: "git",
      outcome: "skipped",
      detail: "The directory is already inside a git repository.",
    };
  }
  const result = await run([git, "init", "--quiet"], directory);
  return result.code === 0
    ? { step: "git", outcome: "done", detail: "Started a git repository." }
    : {
        step: "git",
        outcome: "failed",
        detail: `git init failed (exit ${result.code}):\n${tail(result.output)}`,
      };
}
