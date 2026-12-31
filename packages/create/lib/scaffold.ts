/**
 * `scaffold()`: makes a new app on disk, or with `dryRun` says what it
 * would make. It writes files only: installing dependencies, generating the
 * typed client's map and `git init` are the command's steps.
 */
import type { ScaffoldFile } from "./compose";
import type { BaseName, CoreName, ModuleName } from "./modules";
import type { ImpliedModule } from "./selection";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, resolve, sep } from "node:path";
import process from "node:process";
import { compose } from "./compose";
import { ScaffoldError } from "./errors";
import { resolveSelection } from "./selection";

/** What to make. */
export interface ScaffoldOptions {
  /** Where to make the app: a new or empty directory, relative to `cwd` or absolute. */
  readonly directory: string;
  /** The app's package name; default the directory's name, made a valid one. */
  readonly name?: string;
  /** The base; default `"common"`. */
  readonly base?: BaseName;
  /** The modules to add; those they imply come too. */
  readonly modules?: readonly ModuleName[];
  /** The parts of the core to leave out. */
  readonly without?: readonly CoreName[];
  /** Whether to write `AGENTS.md`; default `true`. */
  readonly agentRules?: boolean;
  /** Whether to write a `.env` beside `.env.example`, secrets left empty; default `false`. */
  readonly env?: boolean;
  /** Write into a directory that has files, replacing those the app has; default `false`. */
  readonly force?: boolean;
  /** Work everything out and write nothing; default `false`. */
  readonly dryRun?: boolean;
  /** What `directory` is relative to; default the process's working directory. */
  readonly cwd?: string;
  /** The bunnery version the app depends on; default this package's own. */
  readonly version?: string;
}

/** What was made, or with `dryRun` would be. */
export interface ScaffoldResult {
  /** The app's directory, absolute. */
  readonly directory: string;
  /** The app's package name. */
  readonly name: string;
  /** The directory's own name, when the package name had to differ from it. */
  readonly renamedFrom?: string;
  /** The base. */
  readonly base: BaseName;
  /** The modules, those implied included. */
  readonly modules: readonly ModuleName[];
  /** The parts of the core the app keeps. */
  readonly core: readonly CoreName[];
  /** The modules that came in because another needs them. */
  readonly implied: readonly ImpliedModule[];
  /** Every file's path in the app, sorted. */
  readonly files: readonly string[];
  /** The app's dependencies and their ranges. */
  readonly dependencies: Readonly<Record<string, string>>;
  /** The app's development dependencies and their ranges. */
  readonly devDependencies: Readonly<Record<string, string>>;
  /** Whether the files were written (`false` with `dryRun`). */
  readonly written: boolean;
  /** Whether the typed client's map was written for this app, or must be generated after the install. */
  readonly clientMap: "shipped" | "generate";
  /** What to do next, in order. */
  readonly nextSteps: readonly string[];
}

/** The `version` of a parsed `package.json`, checked. */
function readVersion(manifest: unknown): string {
  if (
    typeof manifest === "object" &&
    manifest !== null &&
    "version" in manifest &&
    typeof manifest.version === "string"
  ) {
    return manifest.version;
  }
  throw new Error("@bunnery/create's package.json names no version");
}

/** The package's version, read from its own manifest. */
export async function packageVersion(): Promise<string> {
  return readVersion(
    await Bun.file(new URL("../package.json", import.meta.url)).json(),
  );
}

/**
 * A valid npm package name made from `name`: lower case, spaces and other
 * characters npm refuses turned into `-`, no leading `.` or `_`.
 */
export function packageNameFor(name: string): string {
  const made = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9._~-]+/g, "-")
    .replace(/^[._-]+/, "")
    .replace(/-+$/, "")
    .slice(0, 214);
  return made === "" ? "app" : made;
}

/** Throws unless `directory` can take a new app. */
function checkDirectory(
  given: string,
  directory: string,
  force: boolean,
): void {
  if (given.trim() === "") {
    throw new ScaffoldError(
      "bad-directory",
      "Give the directory to make the app in.",
    );
  }
  if (given.split(/[/\\]/).includes("..")) {
    throw new ScaffoldError(
      "bad-directory",
      `"${given}" climbs out of the current directory with "..". Change to the parent directory first, or give an absolute path.`,
    );
  }
  if (!existsSync(directory)) return;
  if (!statSync(directory).isDirectory()) {
    throw new ScaffoldError(
      "bad-directory",
      `${directory} is a file. Choose a new directory for the app.`,
    );
  }
  if (!force && readdirSync(directory).length > 0) {
    throw new ScaffoldError(
      "not-empty",
      `${directory} already has files in it. Choose a new or empty directory, or pass --force to write the app's files over it (other files are left as they are).`,
    );
  }
}

/** Writes `files` under `directory`, refusing any path that would land outside it. */
function writeFiles(directory: string, files: readonly ScaffoldFile[]): void {
  const root = `${resolve(directory)}${sep}`;
  for (const file of files) {
    const path = resolve(directory, file.path);
    if (!path.startsWith(root)) {
      throw new ScaffoldError(
        "bad-directory",
        `The file ${file.path} would land outside ${directory}.`,
      );
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
  }
}

/**
 * Makes the app `options` describe, or with `dryRun` works it out and
 * writes nothing. Throws a {@link ScaffoldError}, before writing anything,
 * when a name is unknown, the set is refused or the directory cannot take
 * the app.
 */
export async function scaffold(
  options: ScaffoldOptions,
): Promise<ScaffoldResult> {
  const selection = resolveSelection(options);
  const cwd = options.cwd ?? process.cwd();
  const directory = isAbsolute(options.directory)
    ? resolve(options.directory)
    : resolve(cwd, options.directory);
  checkDirectory(options.directory, directory, options.force === true);

  const own = basename(directory);
  const name = options.name ?? packageNameFor(own);
  const composition = compose(selection, {
    name,
    version: options.version ?? (await packageVersion()),
    agentRules: options.agentRules !== false,
    env: options.env === true,
  });

  if (options.dryRun !== true) writeFiles(directory, composition.files);

  return {
    directory,
    name,
    ...(options.name === undefined && name !== own ? { renamedFrom: own } : {}),
    base: selection.base,
    modules: selection.modules,
    core: selection.core,
    implied: selection.implied,
    files: composition.files.map((file) => file.path),
    dependencies: composition.manifest.dependencies,
    devDependencies: composition.manifest.devDependencies,
    written: options.dryRun !== true,
    clientMap: composition.clientMap,
    nextSteps: composition.nextSteps,
  };
}
