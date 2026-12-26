/**
 * Whether the command may ask questions, and whether it may colour what it
 * writes. Both are decided from the environment and the terminal, so a
 * script, a CI job or a coding agent never waits on a prompt nobody sees.
 */

/** The environment, as `process.env` holds it. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** The variables a CI service sets. */
export const CI_VARIABLES: readonly string[] = [
  "CI",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "BUILDKITE",
  "CIRCLECI",
  "TF_BUILD",
  "JENKINS_URL",
];

/** The variables a coding agent's terminal sets. */
export const AGENT_VARIABLES: readonly string[] = [
  "CLAUDECODE",
  "CLAUDE_CODE",
  "CURSOR_AGENT",
  "CODEX_CI",
  "CODEX_SANDBOX",
  "GROK_AGENT",
  "GEMINI_CLI",
  "AGENT",
  "REPL_ID",
];

/** Whether `name` is set to something other than an empty, `0` or `false` value. */
function isSet(env: Environment, name: string): boolean {
  const value = env[name];
  return (
    value !== undefined &&
    value !== "" &&
    value !== "0" &&
    value.toLowerCase() !== "false"
  );
}

/** Why the command will not ask questions, or `undefined` when it may. */
export type QuietReason = "flag" | "json" | "no-terminal" | "ci" | "agent";

/** What decides the mode. */
export interface ModeInput {
  /** The environment. */
  readonly env: Environment;
  /** Whether standard input is a terminal. */
  readonly stdinTTY: boolean;
  /** Whether standard output is a terminal. */
  readonly stdoutTTY: boolean;
  /** `--yes` or `--no-interactive` was given. */
  readonly noPrompts: boolean;
  /** `--json` was given. */
  readonly json: boolean;
}

/** Why the command must not prompt, or `undefined` when it may. */
export function quietReason(input: ModeInput): QuietReason | undefined {
  if (input.noPrompts) return "flag";
  if (input.json) return "json";
  if (!input.stdinTTY || !input.stdoutTTY) return "no-terminal";
  if (CI_VARIABLES.some((name) => isSet(input.env, name))) return "ci";
  if (AGENT_VARIABLES.some((name) => isSet(input.env, name))) return "agent";
  return undefined;
}

/**
 * Whether to colour the output: never with `NO_COLOR` set or `TERM=dumb`,
 * always with `FORCE_COLOR` set to anything but `0` or `false`, and
 * otherwise only on a terminal.
 */
export function useColour(env: Environment, tty: boolean): boolean {
  if ((env.NO_COLOR ?? "") !== "") return false;
  const force = env.FORCE_COLOR;
  if (force !== undefined)
    return force !== "0" && force.toLowerCase() !== "false";
  if (env.TERM === "dumb") return false;
  return tty;
}

/** Styles for the command's own lines, plain when colour is off. */
export interface Styles {
  /** Emphasis. */
  readonly bold: (text: string) => string;
  /** Secondary text. */
  readonly dim: (text: string) => string;
  /** Success. */
  readonly green: (text: string) => string;
  /** A failure. */
  readonly red: (text: string) => string;
  /** A command to run. */
  readonly cyan: (text: string) => string;
}

/** Styles that colour when `colour` is true. */
export function styles(colour: boolean): Styles {
  const wrap = (open: number, close: number) => (text: string) =>
    colour ? `\u001B[${open}m${text}\u001B[${close}m` : text;
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    green: wrap(32, 39),
    red: wrap(31, 39),
    cyan: wrap(36, 39),
  };
}
