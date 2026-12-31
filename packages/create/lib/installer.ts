/**
 * An installer: what one part of an app (its base, a part of the core or a
 * module) adds to it. The composer runs the base's, then the core's, then
 * each module's, in the table's order, and joins what they give.
 */
import type { EnvSection } from "./envFile";
import type { Selection } from "./selection";
import type { ThirdPartyName } from "./versions";

/**
 * The places in the templates' code that installers fill: a line holding
 * only `// bunnery:<place>`. The line is replaced by the snippets given for
 * it, indented as it was, or removed when there are none.
 *
 * - `imports`, `open` and `install`: `src/app.ts`'s imports, what
 *   `createApp()` opens before anything is installed (the database, and
 *   better-auth over it, which the security policy reads), and what it puts
 *   on the app ahead of its routes;
 * - `env`: a key per line in `src/env.ts`'s schema;
 * - `auth-options`: better-auth's options in `src/auth.ts` that depend on
 *   the rest of the app (its own limiter, off where @bunnery/security limits
 *   sign-ins);
 * - `test-imports` and `test-env`: `test/setup.ts`, the tests' preload, which
 *   sets the settings the tests run with (an in-memory database, a secret
 *   made for the run).
 */
export const MARKED_PLACES = [
  "imports",
  "open",
  "install",
  "env",
  "auth-options",
  "test-imports",
  "test-env",
] as const;

/** A place in the templates' code that installers fill. */
export type MarkedPlace = (typeof MARKED_PLACES)[number];

/** A package a part of the app depends on: a bunnery package or a listed third party. */
export type DependencyName = `@bunnery/${string}` | ThirdPartyName;

/** A script of the app's `package.json`. */
export interface AppScript {
  /** The command `bun run <name>` runs. */
  readonly command: string;
  /** What it does, in a few words, for the README. */
  readonly about: string;
}

/** What one part of the app adds. */
export interface InstallerPart {
  /** Template folders, under `templates/`, copied in order; a later file replaces an earlier one at the same path. */
  readonly templates: readonly string[];
  /** Runtime dependencies. */
  readonly dependencies?: readonly DependencyName[];
  /** Development dependencies. */
  readonly devDependencies?: readonly DependencyName[];
  /** Lines for the marked places, each in the order given. */
  readonly snippets?: Partial<Record<MarkedPlace, readonly string[]>>;
  /** The keys it reads, as one section of `.env.example`. */
  readonly env?: EnvSection;
  /** Scripts for `package.json`, each with what it does, for the README's table. */
  readonly scripts?: Readonly<Record<string, AppScript>>;
  /** README's "What is in it" line: the package and what it does in this app, with its guide's address. */
  readonly packages?: readonly string[];
  /** README's and AGENTS.md's "where things are" lines, one per file it adds. */
  readonly layout?: readonly string[];
  /** AGENTS.md's rules for working on what it adds. */
  readonly rules?: readonly string[];
  /** What to do after the scaffold, printed by the command. */
  readonly nextSteps?: readonly string[];
  /** What to do before the app can start (a secret to set), printed ahead of every part's {@link nextSteps}. */
  readonly setup?: readonly string[];
}

/** One part of the app, given the whole selection (a module may change with the others chosen). */
export type Installer = (selection: Selection) => InstallerPart;
