/**
 * The command's arguments: every approved option in both spellings, the
 * one-module flags, `all`, and a usage error for anything else.
 */
import { describe, expect, it } from "bun:test";
import { oneLineCommand, parseArgs } from "../lib/args";

/** The parsed arguments, failing the test on a usage error. */
function parsed(...argv: string[]) {
  const result = parseArgs(argv);
  if (!result.ok) throw new Error(result.message);
  return result.args;
}

/** The usage error's message. */
function refused(...argv: string[]): string {
  const result = parseArgs(argv);
  if (result.ok) throw new Error(`${argv.join(" ")} was accepted`);
  return result.message;
}

describe("parseArgs", () => {
  it("leaves every answer open with no arguments", () => {
    const args = parsed();
    expect(args.directory).toBeUndefined();
    expect(args.base).toBeUndefined();
    expect(args.modules).toBeUndefined();
    expect(args.agentRules).toBeUndefined();
    expect(args.install).toBeUndefined();
    expect(args.git).toBeUndefined();
    expect(args.without).toEqual([]);
  });

  it("reads the directory and the valued options, separate or joined", () => {
    expect(parsed("app", "--base", "nest").base).toBe("nest");
    expect(parsed("--base=nest", "app").directory).toBe("app");
    expect(parsed("--with", "jobs,cache").modules).toEqual(["jobs", "cache"]);
    expect(parsed("--with=jobs, cache,").modules).toEqual(["jobs", "cache"]);
    expect(parsed("--without", "security").without).toEqual(["security"]);
  });

  it("reads the one-module flags with --with, once each", () => {
    expect(parsed("--jobs", "--cache", "--with", "jobs,ui").modules).toEqual([
      "jobs",
      "cache",
      "ui",
    ]);
    expect(parsed("--encryption").modules).toEqual(["encryption"]);
  });

  it("reads all as every module", () => {
    expect(parsed("--with", "all").modules).toEqual([
      "jobs",
      "cache",
      "sql",
      "auth",
      "ui",
      "encryption",
    ]);
  });

  it("reads every switch", () => {
    const args = parsed(
      "--env",
      "--no-agent-rules",
      "--no-install",
      "--no-git",
      "--force",
      "--yes",
      "--no-interactive",
      "--dry-run",
      "--json",
      "--help",
      "--version",
    );
    expect(args).toMatchObject({
      env: true,
      agentRules: false,
      install: false,
      git: false,
      force: true,
      yes: true,
      noInteractive: true,
      dryRun: true,
      json: true,
      help: true,
      version: true,
    });
    expect(parsed("--agent-rules").agentRules).toBe(true);
  });

  it("refuses what it does not know, saying where to look", () => {
    expect(refused("--colour")).toBe(
      "Unknown option --colour. Run `bun create bunnery --help` to see the options.",
    );
    expect(refused("-y")).toContain("use the long form");
    expect(refused("--base", "express")).toContain(
      'There is no base "express". Choose common or nest.',
    );
    expect(refused("--with", "queue")).toContain(
      'There is no package "queue" to add.',
    );
    expect(refused("--without", "common")).toContain(
      '"common" cannot be left out. Only security can.',
    );
    expect(refused("--base")).toContain("--base needs a value.");
    expect(refused("--with", "--jobs")).toContain("--with needs a value.");
    expect(refused("--with=")).toContain("--with needs at least one package.");
    expect(refused("--yes=1")).toContain("--yes takes no value.");
    expect(refused("--jobs=1")).toContain("--jobs takes no value.");
    expect(refused("a", "b")).toContain('Give one directory, not "a" and "b".');
  });
});

describe("oneLineCommand", () => {
  const answers = {
    directory: "my-app",
    base: "common",
    modules: [],
    without: [],
    env: false,
    agentRules: true,
    install: true,
    git: true,
  } as const;

  it("names only what differs from the defaults, and --yes", () => {
    expect(oneLineCommand(answers)).toBe("bun create bunnery my-app --yes");
    expect(
      oneLineCommand({
        ...answers,
        directory: "my app",
        base: "nest",
        modules: ["jobs", "sql"],
        without: ["security"],
        env: true,
        agentRules: false,
        install: false,
        git: false,
      }),
    ).toBe(
      "bun create bunnery 'my app' --base nest --with jobs,sql --without security --env --no-agent-rules --no-install --no-git --yes",
    );
  });

  it("reads back as the same answers", () => {
    const line = oneLineCommand({
      ...answers,
      base: "nest",
      modules: ["cache"],
      env: true,
    });
    const args = parsed(...line.split(" ").slice(3));
    expect(args).toMatchObject({
      directory: "my-app",
      base: "nest",
      modules: ["cache"],
      env: true,
      yes: true,
    });
  });
});
