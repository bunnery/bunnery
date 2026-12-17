#!/usr/bin/env bun
/**
 * The `bunnery-encryption` command:
 *
 * ```sh
 * bunnery-encryption keygen             # a key pair, as two environment lines
 * bunnery-encryption keygen --id 2027   # with an id of your own
 * ```
 *
 * The pair goes to standard output and nothing is written to disk. Exit
 * status: `0`, or `2` for a usage error.
 */
import process from "node:process";
import { parseArgs } from "node:util";
import { generateEncryptionKeys } from "./keygen";

const USAGE = "Usage: bunnery-encryption keygen [--id <id>]";

/** Runs the command; returns what it prints, and where. */
export function run(args: readonly string[]): {
  /** The exit status. */
  readonly status: 0 | 2;
  /** The text to print, on standard output for `0` and standard error for `2`. */
  readonly text: string;
} {
  try {
    const { positionals, values } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        id: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) return { status: 0, text: USAGE };
    if (positionals.length !== 1 || positionals[0] !== "keygen")
      return { status: 2, text: USAGE };
    const keys = generateEncryptionKeys({ id: values.id });
    return {
      status: 0,
      text: [
        "# The server's secret. Never commit it or send it to a browser.",
        `ENCRYPTION_PRIVATE_KEYS=${keys.privateKey}`,
        "",
        "# The frontend's key. Not a secret.",
        `ENCRYPTION_PUBLIC_KEY=${keys.publicKey}`,
      ].join("\n"),
    };
  } catch (error) {
    return {
      status: 2,
      text: `${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    };
  }
}

if (import.meta.main) {
  const { status, text } = run(process.argv.slice(2));
  (status === 0 ? process.stdout : process.stderr).write(`${text}\n`);
  process.exitCode = status;
}
