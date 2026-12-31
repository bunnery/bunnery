/**
 * The command end to end in this process: `main()` with its terminal, its
 * questions and its programs replaced, so every path is checked without a
 * TTY, an install or a git: the exit codes, --json, --dry-run, the
 * questions asked only for what the flags left open, a cancel, and the
 * steps after the files.
 */
import type { CommandContext } from "../lib/cli";
import type { BaseName, ModuleName } from "../lib/modules";
import type { Answer, Prompter } from "../lib/prompts";
import type { RunResult } from "../lib/steps";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { z } from "zod";
import { EXIT, main } from "../lib/cli";
import { CANCELLED } from "../lib/prompts";

const scratch = mkdtempSync(join(tmpdir(), "create-cli-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

/** A run's output and the programs it ran. */
interface Run {
  code: number;
  out: string;
  err: string;
  ran: string[][];
  asked: string[];
  cwd: string;
}

/** What the fake prompter answers, by question; one not given takes its default. */
interface Answers {
  /** The directory. */
  directory?: Answer<string>;
  /** The base. */
  base?: Answer<BaseName>;
  /** The packages to add. */
  modules?: Answer<ModuleName[]>;
}

/** Runs the command in a fresh folder. */
async function command(
  argv: string[],
  options: {
    tty?: boolean;
    env?: Record<string, string>;
    answers?: Answers;
    exit?: (argv: readonly string[]) => number;
  } = {},
): Promise<Run> {
  const cwd = join(scratch, `run-${count++}`);
  mkdirSync(cwd);
  const run: Run = { code: 0, out: "", err: "", ran: [], asked: [], cwd };
  const answer = <T>(name: string, given: T | undefined, fallback: T) => {
    run.asked.push(name);
    return Promise.resolve(given ?? fallback);
  };
  const prompter: Prompter = {
    intro: () => {},
    directory: (initial) =>
      answer<Answer<string>>("directory", options.answers?.directory, initial),
    base: () =>
      answer<Answer<BaseName>>("base", options.answers?.base, "common"),
    modules: () =>
      answer<Answer<ModuleName[]>>("modules", options.answers?.modules, []),
    confirm: (message, initial) =>
      answer<Answer<boolean>>(message, undefined, initial),
    progress: () => ({ done: () => {}, failed: () => {} }),
    note: (text) => (run.out += `${text}\n`),
    cancel: (message) => (run.err += `${message}\n`),
    outro: (message) => (run.out += `${message}\n`),
  };
  const context: CommandContext = {
    io: { out: (text) => (run.out += text), err: (text) => (run.err += text) },
    env: options.env ?? {},
    cwd,
    tty: { stdin: options.tty ?? false, stdout: options.tty ?? false },
    prompter: () => Promise.resolve(prompter),
    run: (programArgv): Promise<RunResult> => {
      run.ran.push([...programArgv]);
      if (programArgv[1] === "rev-parse")
        return Promise.resolve({ code: 128, output: "not a git repository" });
      return Promise.resolve({
        code: options.exit?.(programArgv) ?? 0,
        output: "program output",
      });
    },
    which: (name) => `/usr/bin/${name}`,
  };
  run.code = await main(argv, context);
  return run;
}

/** The programs a run ran, by their first arguments after the program. */
const programs = (run: Run) => run.ran.map((argv) => argv.slice(1).join(" "));

describe("bun create bunnery", () => {
  it("--version and --help answer and exit 0", async () => {
    const version = await command(["--version"]);
    expect(version.code).toBe(EXIT.done);
    expect(version.out).toMatch(/^\d+\.\d+\.\d+/);
    const help = await command(["--help"]);
    expect(help.out).toContain(
      "Usage: bun create bunnery [directory] [options]",
    );
    for (const flag of [
      "--with",
      "--without",
      "--env",
      "--no-agent-rules",
      "--dry-run",
      "--json",
    ]) {
      expect(help.out).toContain(flag);
    }
  });

  it("makes the app with the defaults when it may not ask, installs, generates the map and starts git", async () => {
    const run = await command(["shop"]);
    expect(run.code).toBe(EXIT.done);
    expect(run.asked).toEqual([]);
    expect(existsSync(join(run.cwd, "shop/src/app.ts"))).toBe(true);
    expect(programs(run)).toEqual([
      "install",
      "run gen:client",
      "rev-parse --is-inside-work-tree",
      "init --quiet",
    ]);
    expect(run.out).toContain("Made shop in shop: common, security included.");
    expect(run.out).toContain("cd shop");
    expect(run.out).toContain("bun run dev");
    expect(run.out).not.toContain("bun install");
  });

  it("without a directory and unable to ask, takes my-app and says how to ask for it", async () => {
    const run = await command(["--no-install", "--no-git"], {
      env: { CLAUDECODE: "1" },
      tty: true,
    });
    expect(run.code).toBe(EXIT.done);
    expect(run.asked).toEqual([]);
    expect(existsSync(join(run.cwd, "my-app/package.json"))).toBe(true);
    expect(run.out).toContain(
      "Asked nothing, since this is a coding agent's terminal, and took the defaults: directory my-app, base common, packages none.",
    );
    expect(run.out).toContain(
      "The same app without questions: bun create bunnery my-app --no-install --no-git --yes",
    );
    // Not installed: the map it ships is the right one, so only the install is left.
    expect(run.out).toContain("bun install");
    expect(run.out).not.toContain("gen:client");
  });

  it("--no-interactive without a directory is a usage error", async () => {
    const run = await command(["--no-interactive"]);
    expect(run.code).toBe(EXIT.usage);
    expect(run.err).toContain("Give the directory to make the app in");
    expect(readdirSync(run.cwd)).toEqual([]);
  });

  it("a wrong option exits 2 and writes nothing", async () => {
    for (const argv of [
      ["app", "--colour"],
      ["app", "--with", "queue"],
      ["../escape"],
    ]) {
      const run = await command(argv);
      expect({ argv, code: run.code }).toEqual({ argv, code: EXIT.usage });
      expect(readdirSync(run.cwd)).toEqual([]);
    }
  });

  it("refuses ui without security and without jobs, exit 2, naming both ways out", async () => {
    const run = await command(["app", "--ui", "--without", "security"]);
    expect(run.code).toBe(EXIT.usage);
    expect(run.err).toContain("--with jobs");
    expect(run.err).toContain("drop --without security");
  });

  it("refuses a directory with files, exit 1, and writes nothing there", async () => {
    const cwdRun = await command(["--version"]);
    const target = join(cwdRun.cwd, "full");
    mkdirSync(target);
    writeFileSync(join(target, "keep.txt"), "x");
    const run = await command([target, "--no-install", "--no-git"]);
    expect(run.code).toBe(EXIT.failed);
    expect(run.err).toContain("already has files in it");
    expect(readdirSync(target)).toEqual(["keep.txt"]);
  });

  it("--dry-run lists the files and runs nothing", async () => {
    const run = await command(["app", "--dry-run"]);
    expect(run.code).toBe(EXIT.done);
    expect(run.out).toContain("Would make app in app");
    expect(run.out).toContain("  src/app.ts");
    expect(run.ran).toEqual([]);
    expect(readdirSync(run.cwd)).toEqual([]);
  });

  it("--json prints one JSON document, for success and for a refusal", async () => {
    const run = await command(["app", "--json", "--no-git"]);
    const result = z.record(z.string(), z.json()).parse(JSON.parse(run.out));
    expect(result).toMatchObject({
      ok: true,
      name: "app",
      base: "common",
      core: ["security"],
      written: true,
    });
    expect(result.steps).toEqual([
      {
        step: "install",
        outcome: "done",
        detail: "Installed the dependencies.",
      },
      {
        step: "client",
        outcome: "done",
        detail: "Generated the typed client's map.",
      },
      { step: "git", outcome: "skipped", detail: "Not asked to start one." },
    ]);
    const refusal = await command(["app", "--json", "--base", "express"]);
    expect(refusal.code).toBe(EXIT.usage);
    expect(JSON.parse(refusal.out)).toMatchObject({
      ok: false,
      error: { code: "usage" },
    });
    expect(refusal.err).toBe("");
  });

  it("a failed install exits 1, says what to do, and leaves the files", async () => {
    const run = await command(["app", "--no-git"], {
      exit: (argv) => (argv[1] === "install" ? 1 : 0),
    });
    expect(run.code).toBe(EXIT.failed);
    expect(run.out).toContain("bun install failed (exit 1)");
    expect(run.out).toContain("program output");
    expect(programs(run)).toEqual(["install"]);
    expect(existsSync(join(run.cwd, "app/package.json"))).toBe(true);
  });

  it("skips git inside a repository", async () => {
    const cwd = join(scratch, `run-${count++}`);
    mkdirSync(cwd);
    const ran: string[][] = [];
    const out: string[] = [];
    await main(["app", "--no-install"], {
      io: { out: (text) => out.push(text), err: () => {} },
      env: {},
      cwd,
      tty: { stdin: false, stdout: false },
      run: (argv) => {
        ran.push([...argv]);
        return Promise.resolve({ code: 0, output: "true\n" });
      },
      which: (name) => `/usr/bin/${name}`,
    });
    expect(ran.map((argv) => argv[1])).toEqual(["rev-parse"]);
    expect(out.join("")).toContain("already inside a git repository");
  });

  describe("at a terminal", () => {
    it("asks only what the flags left open", async () => {
      const all = await command([], {
        tty: true,
        answers: { directory: "asked", modules: [] },
      });
      expect(all.code).toBe(EXIT.done);
      expect(all.asked).toEqual([
        "directory",
        "base",
        "modules",
        "Add AGENTS.md, instructions for coding agents?",
        "Start a git repository?",
        "Install the dependencies now?",
      ]);
      expect(existsSync(join(all.cwd, "asked/package.json"))).toBe(true);
      const some = await command(
        ["app", "--base", "common", "--no-agent-rules", "--no-git"],
        { tty: true },
      );
      expect(some.asked).toEqual(["modules", "Install the dependencies now?"]);
      expect(some.code).toBe(EXIT.done);
      expect(existsSync(join(some.cwd, "app/AGENTS.md"))).toBe(false);
    });

    it("a cancel exits 130 and writes nothing", async () => {
      const run = await command([], {
        tty: true,
        answers: { base: CANCELLED },
      });
      expect(run.code).toBe(EXIT.cancelled);
      expect(run.err).toContain("Cancelled. Nothing was written.");
      expect(readdirSync(run.cwd)).toEqual([]);
    });

    it("negative control: the same run with --yes asks nothing", async () => {
      const run = await command(["app", "--yes", "--no-install", "--no-git"], {
        tty: true,
      });
      expect(run.asked).toEqual([]);
    });
  });
});
