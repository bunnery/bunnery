#!/usr/bin/env bun
/**
 * The command: `bun create bunnery [directory] [options]`, which Bun runs
 * as `bunx @bunnery/create` (or `create-bunnery`) with the arguments after
 * the template name. Importing this module runs nothing; the command starts
 * only when the file is run.
 */
import process from "node:process";
import { BASES, CORE, MODULES } from "./modules";

/** Where the command writes, so a test can read what it said. */
export interface CommandIo {
  /** Writes to standard output. */
  readonly out: (text: string) => void;
  /** Writes to standard error. */
  readonly err: (text: string) => void;
}

/** The package's version, read from its own manifest. */
export async function packageVersion(): Promise<string> {
  const manifest = (await Bun.file(
    new URL("../package.json", import.meta.url),
  ).json()) as { version: string };
  return manifest.version;
}

/** The help text, built from the tables so it lists every module. */
export function helpText(): string {
  const width = Math.max(...MODULES.map((m) => m.name.length));
  return [
    "Usage: bun create bunnery [directory] [options]",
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
  ].join("\n");
}

/** Runs the command with `argv` (the arguments after the command's name); resolves its exit code. */
export async function main(
  argv: readonly string[],
  io: CommandIo,
): Promise<number> {
  if (argv.includes("--version")) {
    io.out(`${await packageVersion()}\n`);
    return 0;
  }
  io.out(helpText());
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
