#!/usr/bin/env bun
/**
 * The `bunnery-jobs` command:
 *
 * ```sh
 * BUN_JOBS_SECRET=… bunnery-jobs conform http://127.0.0.1:8080/jobs --echo echo
 * bunnery-jobs conform https://exec.example.com/jobs --echo echo --secret-file ./secret
 * ```
 *
 * `conform` drives a remote executor through the protocol and prints its
 * checklist (`--json` for the report as JSON). The secret is read from
 * `BUN_JOBS_SECRET` or from the file `--secret-file` names, never from the
 * command line, where `ps` and the shell's history would show it. Exit
 * status: `0` when the executor conforms, `1` when a `must` check failed,
 * `2` for a usage error.
 *
 * It runs only when executed, never on import.
 */
import process from "node:process";
import { parseArgs } from "node:util";
import { conformRemoteExecutor } from "../remote/testing/conform";

/** What the command prints for a usage error or `--help`. */
const USAGE = [
  "Usage: bunnery-jobs conform <url> --echo <name> [--secret-file <path>] [--unknown <name>] [--skip <check id>]... [--timeout <ms>] [--json]",
  "",
  "  <url>            the executor's URL, mount path included",
  "  --echo <name>    a job name it runs whose handler answers its data unchanged",
  "  --secret-file    a file holding the shared secret (default: BUN_JOBS_SECRET)",
  "  --unknown        a job name it does not run (default: bun-jobs:conformance-unknown)",
  "  --skip           a check to skip, for what the executor does not claim to do",
  "  --timeout        the longest one request may take, in ms (default: 10000)",
  "  --json           print the report as JSON instead of a checklist",
].join("\n");

/** What {@link run} answers: the exit status and what to print where. */
export interface CommandResult {
  /** The exit status. */
  readonly status: 0 | 1 | 2;
  /** What goes to standard output. */
  readonly stdout: string;
  /** What goes to standard error. */
  readonly stderr: string;
}

/** The I/O the command uses, so a test can supply its own. */
export interface CommandIO {
  /** The environment (`BUN_JOBS_SECRET`). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Reads a file as text. */
  readonly readFile: (path: string) => Promise<string>;
  /** How requests reach the executor. Defaults to the global `fetch`. */
  readonly fetch?: (request: Request) => Promise<Response>;
}

/** A usage error. */
function usage(message: string): CommandResult {
  return { status: 2, stdout: "", stderr: `${message}\n\n${USAGE}` };
}

/** Runs the command with `args` (without the program's name). */
export async function run(
  args: readonly string[],
  io: CommandIO,
): Promise<CommandResult> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        echo: { type: "string" },
        "secret-file": { type: "string" },
        secret: { type: "string" },
        unknown: { type: "string" },
        skip: { type: "string", multiple: true },
        timeout: { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    return usage(error instanceof Error ? error.message : String(error));
  }
  const { positionals, values } = parsed;
  if (values.help === true) {
    return { status: 0, stdout: USAGE, stderr: "" };
  }
  if (values.secret !== undefined) {
    return usage(
      "--secret is not taken: a secret on the command line shows in ps and the shell's history. Set BUN_JOBS_SECRET, or pass --secret-file <path>",
    );
  }
  if (positionals[0] !== "conform") {
    return usage(
      positionals.length === 0
        ? "Name a command: conform"
        : `Unknown command: ${positionals[0]}`,
    );
  }
  if (positionals.length !== 2) {
    return usage("conform takes one URL");
  }
  const url = positionals[1]!;
  if (values.echo === undefined || values.echo === "") {
    return usage(
      "--echo <name> is required: a job name whose handler answers its data unchanged",
    );
  }
  let secret: string | undefined;
  if (values["secret-file"] !== undefined) {
    try {
      secret = (await io.readFile(values["secret-file"])).trim();
    } catch (error) {
      return usage(
        `Could not read the secret file: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    secret = io.env.BUN_JOBS_SECRET;
  }
  if (secret === undefined || secret === "") {
    return usage(
      "No secret: set BUN_JOBS_SECRET, or pass --secret-file <path>",
    );
  }
  let timeoutMs: number | undefined;
  if (values.timeout !== undefined) {
    timeoutMs = Number(values.timeout);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
      return usage(
        `--timeout must be a whole number of ms, not ${values.timeout}`,
      );
    }
  }
  let report;
  try {
    report = await conformRemoteExecutor({
      url,
      secret,
      echoName: values.echo,
      ...(values.unknown === undefined ? {} : { unknownName: values.unknown }),
      ...(values.skip === undefined ? {} : { skip: values.skip }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(io.fetch === undefined ? {} : { fetch: io.fetch }),
    });
  } catch (error) {
    return usage(error instanceof Error ? error.message : String(error));
  }
  const stdout =
    values.json === true
      ? JSON.stringify(
          {
            subject: report.subject,
            ok: report.ok,
            protocol: report.protocol,
            checks: report.checks,
          },
          null,
          2,
        )
      : report.toMarkdown();
  return { status: report.ok ? 0 : 1, stdout, stderr: "" };
}

if (import.meta.main) {
  const result = await run(process.argv.slice(2), {
    env: process.env,
    readFile: async (path) => await Bun.file(path).text(),
  });
  if (result.stdout !== "") {
    process.stdout.write(`${result.stdout}\n`);
  }
  if (result.stderr !== "") {
    process.stderr.write(`${result.stderr}\n`);
  }
  process.exitCode = result.status;
}
