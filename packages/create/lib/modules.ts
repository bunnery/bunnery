/**
 * What a new app can be made of: its base, the packages that come in by
 * choice, and the core that is always there unless left out.
 *
 * These tables are the single source the command, its prompts, its help
 * and the programmatic API read, so a module is named, described and
 * ordered in one place.
 */

/** The bases an app is built on, in the order the prompt lists them. */
export const BASE_NAMES = ["common", "nest"] as const;

/** An app's base: a plain @bunnery/common server, or a NestJS app on @bunnery/nest. */
export type BaseName = (typeof BASE_NAMES)[number];

/** The packages an app can add, in the order they are listed and installed. */
export const MODULE_NAMES = [
  "jobs",
  "cache",
  "sql",
  "auth",
  "ui",
  "encryption",
] as const;

/** A package an app can add. */
export type ModuleName = (typeof MODULE_NAMES)[number];

/** The parts of the core an app can leave out. */
export const CORE_NAMES = ["security"] as const;

/** A part of the core an app can leave out. */
export type CoreName = (typeof CORE_NAMES)[number];

/** One base, as the command describes it. */
export interface BaseInfo {
  /** Its name, as `--base` takes it. */
  readonly name: BaseName;
  /** One line saying what an app on it is. */
  readonly summary: string;
}

/** One module, as the command describes it. */
export interface ModuleInfo {
  /** Its name, as `--with` and its own flag (`--jobs`) take it. */
  readonly name: ModuleName;
  /** The package it adds. */
  readonly package: `@bunnery/${string}`;
  /** One line saying what it gives the app. */
  readonly summary: string;
  /** The modules it brings in with it: `auth` stores its users with `sql`. */
  readonly implies: readonly ModuleName[];
}

/** One part of the core, as the command describes it. */
export interface CoreInfo {
  /** Its name, as `--without` takes it. */
  readonly name: CoreName;
  /** The package it is. */
  readonly package: `@bunnery/${string}`;
  /** One line saying what the app loses without it. */
  readonly summary: string;
}

/** Every base, in the order the prompt lists them; the first is the default. */
export const BASES: readonly BaseInfo[] = [
  {
    name: "common",
    summary: "a Bun HTTP server with Express-style routes (@bunnery/common)",
  },
  {
    name: "nest",
    summary: "a NestJS app running on Bun (@bunnery/nest)",
  },
];

/** Every module, in the order they are listed and installed. */
export const MODULES: readonly ModuleInfo[] = [
  {
    name: "jobs",
    package: "@bunnery/jobs",
    summary: "background jobs, schedules and queues",
    implies: [],
  },
  {
    name: "cache",
    package: "@bunnery/cache",
    summary: "a cache for values and whole responses",
    implies: [],
  },
  {
    name: "sql",
    package: "@bunnery/sql",
    summary: "a SQL database with its schema kept in step",
    implies: [],
  },
  {
    name: "auth",
    package: "@bunnery/auth",
    summary: "sign-up, sign-in and sessions with better-auth (brings sql)",
    implies: ["sql"],
  },
  {
    name: "ui",
    package: "@bunnery/ui",
    summary:
      "admin dashboards: the security console, and the jobs console with jobs (brings auth)",
    implies: ["auth"],
  },
  {
    name: "encryption",
    package: "@bunnery/encryption",
    summary: "requests and replies encrypted end to end with public keys",
    implies: [],
  },
];

/** The core an app has unless `--without` leaves a part out. */
export const CORE: readonly CoreInfo[] = [
  {
    name: "security",
    package: "@bunnery/security",
    summary: "request defence: rate limits, bans and security headers",
  },
];

/** Whether `value` names a base. */
export function isBaseName(value: string): value is BaseName {
  return (BASE_NAMES as readonly string[]).includes(value);
}

/** Whether `value` names a module. */
export function isModuleName(value: string): value is ModuleName {
  return (MODULE_NAMES as readonly string[]).includes(value);
}

/** Whether `value` names a part of the core. */
export function isCoreName(value: string): value is CoreName {
  return (CORE_NAMES as readonly string[]).includes(value);
}
