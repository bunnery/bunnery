/**
 * The command's arguments: long options only, since Bun refuses a short
 * one such as `-y` before the package runs. A value may follow its option
 * (`--base nest`) or be joined to it (`--base=nest`).
 */
import type { BaseName, CoreName, ModuleName } from "./modules";
import {
  BASE_NAMES,
  CORE_NAMES,
  isBaseName,
  isCoreName,
  isModuleName,
  MODULE_NAMES,
} from "./modules";

/** What the arguments asked for. An answer left out is `undefined`: the prompts or the defaults supply it. */
export interface ParsedArgs {
  /** The directory to make the app in. */
  readonly directory?: string;
  /** `--base`. */
  readonly base?: BaseName;
  /** The modules from `--with` and the one-module flags, or `undefined` when neither was given. */
  readonly modules?: readonly ModuleName[];
  /** `--without`. */
  readonly without: readonly CoreName[];
  /** `--env`: also write a `.env`. */
  readonly env: boolean;
  /** `--agent-rules` (`true`) or `--no-agent-rules` (`false`). */
  readonly agentRules?: boolean;
  /** `--no-install` (`false`). */
  readonly install?: boolean;
  /** `--no-git` (`false`). */
  readonly git?: boolean;
  /** `--force`. */
  readonly force: boolean;
  /** `--yes`: take the defaults, never prompt. */
  readonly yes: boolean;
  /** `--no-interactive`: never prompt, and fail on a missing answer. */
  readonly noInteractive: boolean;
  /** `--dry-run`. */
  readonly dryRun: boolean;
  /** `--json`. */
  readonly json: boolean;
  /** `--help`. */
  readonly help: boolean;
  /** `--version`. */
  readonly version: boolean;
}

/** The arguments' reading: what they asked for, or what is wrong with them. */
export type ArgsResult =
  | { readonly ok: true; readonly args: ParsedArgs }
  | { readonly ok: false; readonly message: string };

/** The options that stand alone, and what each sets. */
const SWITCHES: Readonly<Record<string, (args: Mutable) => void>> = {
  "--env": (args) => (args.env = true),
  "--agent-rules": (args) => (args.agentRules = true),
  "--no-agent-rules": (args) => (args.agentRules = false),
  "--no-install": (args) => (args.install = false),
  "--no-git": (args) => (args.git = false),
  "--force": (args) => (args.force = true),
  "--yes": (args) => (args.yes = true),
  "--no-interactive": (args) => (args.noInteractive = true),
  "--dry-run": (args) => (args.dryRun = true),
  "--json": (args) => (args.json = true),
  "--help": (args) => (args.help = true),
  "--version": (args) => (args.version = true),
};

/** The options that take a value. */
const VALUED = new Set(["--base", "--with", "--without"]);

/** `ParsedArgs` while it is being read. */
type Mutable = { -readonly [K in keyof ParsedArgs]: ParsedArgs[K] } & {
  modules?: ModuleName[];
  without: CoreName[];
};

/** A usage error's text, with where to look. */
const usage = (message: string): ArgsResult => ({
  ok: false,
  message: `${message} Run \`bun create bunnery --help\` to see the options.`,
});

/** The items of a comma-separated list, trimmed, empty ones dropped. */
const items = (value: string): string[] =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");

/** Reads `argv`, the arguments after the command's name. */
export function parseArgs(argv: readonly string[]): ArgsResult {
  const args: Mutable = {
    without: [],
    env: false,
    force: false,
    yes: false,
    noInteractive: false,
    dryRun: false,
    json: false,
    help: false,
    version: false,
  };
  const addModule = (name: ModuleName) => {
    args.modules = [...(args.modules ?? []), name];
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (!arg.startsWith("-") || arg === "-") {
      if (args.directory !== undefined) {
        return usage(
          `Give one directory, not "${args.directory}" and "${arg}".`,
        );
      }
      args.directory = arg;
      continue;
    }
    if (!arg.startsWith("--")) {
      return usage(
        `Short options such as ${arg} are not read; use the long form (--yes, --help).`,
      );
    }
    const equals = arg.indexOf("=");
    const name = equals === -1 ? arg : arg.slice(0, equals);
    const toggle = SWITCHES[name];
    if (toggle) {
      if (equals !== -1) return usage(`${name} takes no value.`);
      toggle(args);
      continue;
    }
    const moduleName = name.slice(2);
    if (isModuleName(moduleName)) {
      if (equals !== -1) return usage(`${name} takes no value.`);
      addModule(moduleName);
      continue;
    }
    if (!VALUED.has(name)) return usage(`Unknown option ${name}.`);

    let value: string;
    if (equals !== -1) value = arg.slice(equals + 1);
    else {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--"))
        return usage(`${name} needs a value.`);
      value = next;
      index++;
    }

    if (name === "--base") {
      if (!isBaseName(value)) {
        return usage(
          `There is no base "${value}". Choose ${BASE_NAMES.join(" or ")}.`,
        );
      }
      args.base = value;
    } else if (name === "--with") {
      const list = items(value);
      if (list.length === 0) return usage("--with needs at least one package.");
      for (const item of list) {
        if (item === "all") MODULE_NAMES.forEach(addModule);
        else if (isModuleName(item)) addModule(item);
        else {
          return usage(
            `There is no package "${item}" to add. Choose from ${MODULE_NAMES.join(", ")}, or all.`,
          );
        }
      }
    } else {
      for (const item of items(value)) {
        if (!isCoreName(item)) {
          return usage(
            `"${item}" cannot be left out. Only ${CORE_NAMES.join(", ")} can.`,
          );
        }
        args.without.push(item);
      }
    }
  }

  if (args.modules) args.modules = [...new Set(args.modules)];
  args.without = [...new Set(args.without)];
  return { ok: true, args };
}

/**
 * The one command that makes the same app with no question asked, for a
 * run that could not ask and for the record of one that did.
 */
export function oneLineCommand(answers: {
  readonly directory: string;
  readonly base: BaseName;
  readonly modules: readonly ModuleName[];
  readonly without: readonly CoreName[];
  readonly env: boolean;
  readonly agentRules: boolean;
  readonly install: boolean;
  readonly git: boolean;
}): string {
  const parts = ["bun", "create", "bunnery", quote(answers.directory)];
  if (answers.base !== "common") parts.push("--base", answers.base);
  if (answers.modules.length > 0)
    parts.push("--with", answers.modules.join(","));
  if (answers.without.length > 0)
    parts.push("--without", answers.without.join(","));
  if (answers.env) parts.push("--env");
  if (!answers.agentRules) parts.push("--no-agent-rules");
  if (!answers.install) parts.push("--no-install");
  if (!answers.git) parts.push("--no-git");
  parts.push("--yes");
  return parts.join(" ");
}

/** `value` quoted for a POSIX shell when it needs to be. */
function quote(value: string): string {
  return /^[\w./@:+-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", `'\\''`)}'`;
}
