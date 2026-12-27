/**
 * The option sets the package's checks make apps from: the composed-app
 * test, the client maps shipped for `--no-install`, and the scaffold
 * matrix. Each is named by its selection key (`selectionKey`).
 */
import type { BaseName, CoreName, ModuleName } from "../lib/modules";

/** One option set. */
export interface OptionSet {
  /** Its selection key, which names its folder and its client map. */
  readonly key: string;
  /** The base. */
  readonly base: BaseName;
  /** The modules asked for. */
  readonly modules: readonly ModuleName[];
  /** The parts of the core left out. */
  readonly without: readonly CoreName[];
  /** The `bun create bunnery` arguments that make it, after the directory. */
  readonly args: readonly string[];
}

/** Every set the checks make, in order. A new module adds its own. */
export const OPTION_SETS: readonly OptionSet[] = [
  { key: "common", base: "common", modules: [], without: [], args: [] },
  {
    key: "common-without-security",
    base: "common",
    modules: [],
    without: ["security"],
    args: ["--without", "security"],
  },
  {
    key: "common+jobs",
    base: "common",
    modules: ["jobs"],
    without: [],
    args: ["--with", "jobs"],
  },
  {
    key: "common+cache",
    base: "common",
    modules: ["cache"],
    without: [],
    args: ["--with", "cache"],
  },
  {
    key: "common+sql",
    base: "common",
    modules: ["sql"],
    without: [],
    args: ["--with", "sql"],
  },
  {
    key: "common+sql+auth",
    base: "common",
    modules: ["sql", "auth"],
    without: [],
    args: ["--with", "auth"],
  },
  {
    key: "common-without-security+sql+auth",
    base: "common",
    modules: ["sql", "auth"],
    without: ["security"],
    args: ["--with", "auth", "--without", "security"],
  },
  {
    key: "common+encryption",
    base: "common",
    modules: ["encryption"],
    without: [],
    args: ["--with", "encryption"],
  },
  {
    key: "common+sql+auth+ui",
    base: "common",
    modules: ["ui"],
    without: [],
    args: ["--with", "ui"],
  },
  {
    key: "common+jobs+sql+auth+ui",
    base: "common",
    modules: ["jobs", "ui"],
    without: [],
    args: ["--with", "jobs,ui"],
  },
  {
    key: "common-without-security+jobs+sql+auth+ui",
    base: "common",
    modules: ["jobs", "ui"],
    without: ["security"],
    args: ["--with", "jobs,ui", "--without", "security"],
  },
  {
    key: "nest",
    base: "nest",
    modules: [],
    without: [],
    args: ["--base", "nest"],
  },
  {
    key: "nest-without-security",
    base: "nest",
    modules: [],
    without: ["security"],
    args: ["--base", "nest", "--without", "security"],
  },
  {
    key: "nest+jobs",
    base: "nest",
    modules: ["jobs"],
    without: [],
    args: ["--base", "nest", "--with", "jobs"],
  },
  {
    key: "nest+cache",
    base: "nest",
    modules: ["cache"],
    without: [],
    args: ["--base", "nest", "--with", "cache"],
  },
  {
    key: "nest+sql",
    base: "nest",
    modules: ["sql"],
    without: [],
    args: ["--base", "nest", "--with", "sql"],
  },
  {
    key: "common+jobs+cache+sql",
    base: "common",
    modules: ["jobs", "cache", "sql"],
    without: [],
    args: ["--with", "jobs,cache,sql"],
  },
  {
    key: "nest+jobs+cache+sql",
    base: "nest",
    modules: ["jobs", "cache", "sql"],
    without: [],
    args: ["--base", "nest", "--with", "jobs,cache,sql"],
  },
  {
    key: "nest+sql+auth",
    base: "nest",
    modules: ["sql", "auth"],
    without: [],
    args: ["--base", "nest", "--with", "auth"],
  },
  {
    key: "nest-without-security+sql+auth",
    base: "nest",
    modules: ["sql", "auth"],
    without: ["security"],
    args: ["--base", "nest", "--with", "auth", "--without", "security"],
  },
  {
    key: "nest+encryption",
    base: "nest",
    modules: ["encryption"],
    without: [],
    args: ["--base", "nest", "--with", "encryption"],
  },
  {
    key: "nest+sql+auth+ui",
    base: "nest",
    modules: ["ui"],
    without: [],
    args: ["--base", "nest", "--with", "ui"],
  },
  {
    key: "nest+jobs+sql+auth+ui",
    base: "nest",
    modules: ["jobs", "ui"],
    without: [],
    args: ["--base", "nest", "--with", "jobs,ui"],
  },
  {
    key: "nest-without-security+jobs+sql+auth+ui",
    base: "nest",
    modules: ["jobs", "ui"],
    without: ["security"],
    args: ["--base", "nest", "--with", "jobs,ui", "--without", "security"],
  },
];

/** The sets whose typed client's map ships with the package, for an app made with `--no-install`. */
export const SHIPPED_MAPS: readonly string[] = OPTION_SETS.map(
  (set) => set.key,
);

/** The sets the per-change matrix runs; every set runs once per merge window. */
export const QUICK_SETS: readonly string[] = ["common"];
