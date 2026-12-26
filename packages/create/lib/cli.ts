#!/usr/bin/env bun
/**
 * The command: `bun create bunnery [directory] [options]`, which Bun runs
 * as `bunx @bunnery/create` (or `create-bunnery`) with the arguments after
 * the template name. Importing this module runs nothing; the command starts
 * only when the file is run.
 */
import type { ParsedArgs } from "./args";
import type { ScaffoldErrorCode } from "./errors";
import type { Environment, QuietReason, Styles } from "./modes";
import type { BaseName, ModuleName } from "./modules";
import type { Prompter } from "./prompts";
import type { ScaffoldResult } from "./scaffold";
import type { Runner, StepReport } from "./steps";
import { relative } from "node:path";
import process from "node:process";
import { oneLineCommand, parseArgs } from "./args";
import { ScaffoldError } from "./errors";
import { quietReason, styles, useColour } from "./modes";
import { BASES, CORE, MODULES } from "./modules";
import { CANCELLED, checkDirectoryAnswer } from "./prompts";
import { scaffold } from "./scaffold";
import { generateClient, gitInit, install, spawnRunner } from "./steps";

/** Where the command writes, so a test can read what it said. */
export interface CommandIo {
  /** Writes to standard output. */
  readonly out: (text: string) => void;
  /** Writes to standard error. */
  readonly err: (text: string) => void;
}

/** What the command runs in; a test gives its own. */
export interface CommandContext {
  /** Where it writes. */
  readonly io: CommandIo;
  /** The environment; default `process.env`. */
  readonly env?: Environment;
  /** The working directory; default `process.cwd()`. */
  readonly cwd?: string;
  /** Whether standard input and output are terminals; default what they are. */
  readonly tty?: { readonly stdin: boolean; readonly stdout: boolean };
  /** The questions; default `@clack/prompts`, loaded when there is one to ask. */
  readonly prompter?: () => Promise<Prompter>;
  /** Runs `bun install`, `gen:client` and git; default `Bun.spawn`. */
  readonly run?: Runner;
  /** Finds a program on the `PATH`; default `Bun.which`. */
  readonly which?: (name: string) => string | null;
}

/** The exit codes. */
export const EXIT = { done: 0, failed: 1, usage: 2, cancelled: 130 } as const;

/** The directory a run takes when none is given and it may not ask. */
export const DEFAULT_DIRECTORY = "my-app";

/** The package's version, read from its own manifest. */
export async function packageVersion(): Promise<string> {
  const manifest = (await Bun.file(
    new URL("../package.json", import.meta.url),
  ).json()) as {
    version: string;
  };
  return manifest.version;
}

/** The help text, built from the tables so it lists every module. */
export function helpText(): string {
  const width = Math.max(
    ...MODULES.map((m) => m.name.length),
    ...BASES.map((b) => b.name.length),
  );
  const options: [string, string][] = [
    ["--base <name>", "the app's base: common (default) or nest"],
    [
      "--with <list>",
      "add packages, comma-separated, or all; --jobs, --cache … add one each",
    ],
    ["--without <list>", "leave out a part every app has: security"],
    [
      "--env",
      "also write a .env, with the defaults filled in and the secrets left empty",
    ],
    [
      "--agent-rules",
      "write AGENTS.md, instructions for coding agents (the default)",
    ],
    ["--no-agent-rules", "leave AGENTS.md out"],
    ["--no-install", "do not run bun install"],
    ["--no-git", "do not start a git repository"],
    ["--force", "write into a directory that has files, over the app's own"],
    ["--yes", "take the defaults for anything not given, and never ask"],
    ["--no-interactive", "never ask, and fail when the directory is not given"],
    ["--dry-run", "say what it would write, and write nothing"],
    ["--json", "print the result as JSON, for tools"],
    ["--help", "print this"],
    ["--version", "print the version"],
  ];
  const optionWidth = Math.max(...options.map(([name]) => name.length));
  return [
    "Usage: bun create bunnery [directory] [options]",
    "",
    "Makes a new Bun app with the bunnery packages: a tested API defended by",
    "@bunnery/security, with a typed client generated from its routes.",
    "",
    "Options:",
    ...options.map(
      ([name, about]) => `  ${name.padEnd(optionWidth)}  ${about}`,
    ),
    "",
    "Bases (--base):",
    ...BASES.map((b) => `  ${b.name.padEnd(width)}  ${b.summary}`),
    "",
    "Packages (--with a,b or one flag each, such as --jobs):",
    ...MODULES.map((m) => `  ${m.name.padEnd(width)}  ${m.summary}`),
    "",
    "Always included unless left out (--without):",
    ...CORE.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}`),
    "",
    "Exit codes: 0 done, 1 failed, 2 a wrong option or set, 130 cancelled.",
    "",
  ].join("\n");
}

/** The exit code a refusal of `scaffold()` gives. */
function exitFor(code: ScaffoldErrorCode): number {
  return code === "not-empty" || code === "not-available"
    ? EXIT.failed
    : EXIT.usage;
}

/** Every answer, once the flags, the questions or the defaults gave it. */
interface Answers {
  readonly directory: string;
  readonly base: BaseName;
  readonly modules: readonly ModuleName[];
  readonly agentRules: boolean;
  readonly install: boolean;
  readonly git: boolean;
}

/** The answers left to defaults, by name and value, for the record. */
type Defaulted = [string, string][];

/** Gathers the answers: from the flags, then the questions, then the defaults. */
async function gather(
  args: ParsedArgs,
  prompter: Prompter | undefined,
  defaulted: Defaulted,
): Promise<Answers | typeof CANCELLED> {
  let directory = args.directory;
  if (directory === undefined) {
    if (prompter) {
      const answer = await prompter.directory(DEFAULT_DIRECTORY);
      if (answer === CANCELLED) return CANCELLED;
      directory = answer.trim() || DEFAULT_DIRECTORY;
    } else {
      directory = DEFAULT_DIRECTORY;
      defaulted.push(["directory", DEFAULT_DIRECTORY]);
    }
  }

  let base = args.base;
  if (base === undefined) {
    if (prompter) {
      const answer = await prompter.base();
      if (answer === CANCELLED) return CANCELLED;
      base = answer;
    } else {
      base = "common";
      defaulted.push(["base", "common"]);
    }
  }

  let modules = args.modules;
  if (modules === undefined) {
    if (prompter) {
      const answer = await prompter.modules();
      if (answer === CANCELLED) return CANCELLED;
      modules = answer;
    } else {
      modules = [];
      defaulted.push(["packages", "none"]);
    }
  }

  const yesNo = async (
    given: boolean | undefined,
    question: string,
  ): Promise<boolean | typeof CANCELLED> => {
    if (given !== undefined) return given;
    if (!prompter || args.dryRun) return true;
    return prompter.confirm(question, true);
  };
  const agentRules = await yesNo(
    args.agentRules,
    "Add AGENTS.md, instructions for coding agents?",
  );
  if (agentRules === CANCELLED) return CANCELLED;
  const git = await yesNo(args.git, "Start a git repository?");
  if (git === CANCELLED) return CANCELLED;
  const installNow = await yesNo(args.install, "Install the dependencies now?");
  if (installNow === CANCELLED) return CANCELLED;

  return { directory, base, modules, agentRules, install: installNow, git };
}

/** Why a quiet run asked nothing, after "since". */
const QUIET_WORDS: Readonly<Record<QuietReason, string>> = {
  flag: "--yes or --no-interactive was given",
  json: "--json was given",
  "no-terminal": "this is not a terminal",
  ci: "this is a CI job",
  agent: "this is a coding agent's terminal",
};

/** The next steps, in order: into the directory, what the steps left undone, then the app's own. */
function nextSteps(
  result: ScaffoldResult,
  cwd: string,
  steps: readonly StepReport[],
): string[] {
  const done = (step: StepReport["step"]) =>
    steps.some((one) => one.step === step && one.outcome === "done");
  const path = relative(cwd, result.directory) || ".";
  const installed = done("install");
  const mapReady =
    done("client") || (!installed && result.clientMap === "shipped");
  return [
    ...(path === "." ? [] : [`cd ${path}`]),
    ...(installed ? [] : ["bun install"]),
    ...(mapReady ? [] : ["bun run gen:client"]),
    ...result.nextSteps,
  ];
}

/** Runs the command with `argv` (the arguments after the command's name); resolves its exit code. */
export async function main(
  argv: readonly string[],
  context: CommandContext,
): Promise<number> {
  const { io } = context;
  const env = context.env ?? process.env;
  const cwd = context.cwd ?? process.cwd();
  const tty = context.tty ?? {
    stdin: process.stdin.isTTY === true,
    stdout: process.stdout.isTTY === true,
  };
  const parsed = parseArgs(argv);
  const json = argv.includes("--json");
  const style: Styles = styles(!json && useColour(env, tty.stdout));
  const fail = (code: number, errorCode: string, message: string): number => {
    if (json)
      io.out(
        `${JSON.stringify({ ok: false, error: { code: errorCode, message } }, null, 2)}\n`,
      );
    else io.err(`${style.red("Error:")} ${message}\n`);
    return code;
  };

  if (!parsed.ok) return fail(EXIT.usage, "usage", parsed.message);
  const { args } = parsed;
  if (args.version) {
    io.out(`${await packageVersion()}\n`);
    return EXIT.done;
  }
  if (args.help) {
    io.out(helpText());
    return EXIT.done;
  }
  if (args.noInteractive && args.directory === undefined) {
    return fail(
      EXIT.usage,
      "usage",
      "Give the directory to make the app in, such as `bun create bunnery my-app --no-interactive`.",
    );
  }
  if (args.directory !== undefined) {
    const problem = checkDirectoryAnswer(args.directory);
    if (problem !== undefined)
      return fail(EXIT.usage, "bad-directory", problem);
  }

  const quiet = quietReason({
    env,
    stdinTTY: tty.stdin,
    stdoutTTY: tty.stdout,
    noPrompts: args.yes || args.noInteractive,
    json: args.json,
  });
  const version = await packageVersion();
  let prompter: Prompter | undefined;
  if (quiet === undefined) {
    const load =
      context.prompter ??
      (async () => (await import("./prompts")).clackPrompter());
    prompter = await load();
    prompter.intro(`bun create bunnery ${version}`);
  }

  const defaulted: Defaulted = [];
  const answers = await gather(args, prompter, defaulted);
  if (answers === CANCELLED) {
    prompter?.cancel("Cancelled. Nothing was written.");
    return EXIT.cancelled;
  }

  let result: ScaffoldResult;
  try {
    result = await scaffold({
      directory: answers.directory,
      cwd,
      base: answers.base,
      modules: answers.modules,
      without: args.without,
      env: args.env,
      agentRules: answers.agentRules,
      force: args.force,
      dryRun: args.dryRun,
      version,
    });
  } catch (error) {
    if (!(error instanceof ScaffoldError)) throw error;
    if (prompter) {
      prompter.cancel(error.message);
      return exitFor(error.code);
    }
    return fail(exitFor(error.code), error.code, error.message);
  }

  /** A line of the plain output: not with --json, and not inside the prompts' frame. */
  const say = (line: string) => {
    if (!json && !prompter) io.out(`${line}\n`);
  };
  const command = oneLineCommand({
    directory: answers.directory,
    base: result.base,
    modules: result.modules,
    without: args.without,
    env: args.env,
    agentRules: answers.agentRules,
    install: answers.install,
    git: answers.git,
  });
  const notes: string[] = [];
  if (result.renamedFrom !== undefined) {
    notes.push(
      `The package is named ${result.name}: "${result.renamedFrom}" is not a valid package name.`,
    );
  }
  for (const { module, by } of result.implied)
    notes.push(`Added ${module}, which ${by} needs.`);
  if (
    quiet !== undefined &&
    quiet !== "flag" &&
    quiet !== "json" &&
    defaulted.length > 0
  ) {
    const taken = defaulted
      .map(([name, value]) => `${name} ${value}`)
      .join(", ");
    notes.push(
      `Asked nothing, since ${QUIET_WORDS[quiet]}, and took the defaults: ${taken}.`,
      `The same app without questions: ${command}`,
    );
  }

  const where = relative(cwd, result.directory) || ".";
  for (const note of notes) {
    if (prompter) prompter.note(note, "Note");
    else say(style.dim(note));
  }
  const added =
    result.modules.length > 0 ? ` with ${result.modules.join(", ")}` : "";
  const core =
    result.core.length > 0
      ? `, ${result.core.join(", ")} included`
      : ", security left out";
  const summary = `${args.dryRun ? "Would make" : "Made"} ${style.bold(result.name)} in ${where}: ${result.base}${added}${core}.`;
  say(summary);
  if (args.dryRun) for (const file of result.files) say(`  ${file}`);

  const steps: StepReport[] = [];
  if (!args.dryRun) {
    const run = context.run ?? spawnRunner;
    const step = async (message: string, work: () => Promise<StepReport>) => {
      const progress = prompter?.progress(message);
      if (!progress) say(`${message}…`);
      const report = await work();
      steps.push(report);
      const failed = report.outcome === "failed";
      if (progress) (failed ? progress.failed : progress.done)(report.detail);
      else say(failed ? style.red(report.detail) : `  ${report.detail}`);
      return report;
    };
    if (answers.install) {
      const installed = await step("Installing the dependencies", () =>
        install(result.directory, run),
      );
      if (installed.outcome === "done") {
        await step("Generating the typed client", () =>
          generateClient(result.directory, run),
        );
      }
    } else
      steps.push({
        step: "install",
        outcome: "skipped",
        detail: "Not asked to install.",
      });
    if (answers.git) {
      await step("Starting a git repository", () =>
        gitInit(result.directory, run, context.which),
      );
    } else
      steps.push({
        step: "git",
        outcome: "skipped",
        detail: "Not asked to start one.",
      });
  }

  const failed = steps.some((one) => one.outcome === "failed");
  const next = nextSteps(result, cwd, steps);
  if (json) {
    io.out(
      `${JSON.stringify({ ok: !failed, ...result, steps, notes, command, next }, null, 2)}\n`,
    );
  } else if (prompter) {
    prompter.note(next.join("\n"), "Next");
    prompter.outro(
      failed ? `${summary} A step is left to finish (above).` : summary,
    );
  } else {
    say("");
    say("Next:");
    for (const line of next) say(`  ${style.cyan(line)}`);
  }
  return failed ? EXIT.failed : EXIT.done;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), {
    io: {
      out: (text) => process.stdout.write(text),
      err: (text) => process.stderr.write(text),
    },
  });
}
