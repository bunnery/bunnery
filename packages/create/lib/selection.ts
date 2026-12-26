/**
 * What an app is made of, worked out from what was asked: the base, the
 * modules with those they imply, and the parts of the core kept. Every
 * refusal of a set is made here, before anything is written.
 */
import type { BaseName, CoreName, ModuleName } from "./modules";
import { ScaffoldError } from "./errors";
import {
  BASE_NAMES,
  CORE_NAMES,
  isBaseName,
  isCoreName,
  isModuleName,
  MODULE_NAMES,
  MODULES,
} from "./modules";

/**
 * The modules a base cannot take yet, because their files for it are still
 * being written: asked for there, they are refused rather than made from
 * another base's files. An entry goes when the module lands on the base.
 */
const NOT_YET_ON: Readonly<Partial<Record<BaseName, readonly ModuleName[]>>> = {
  nest: ["auth", "encryption", "ui"],
};

/** What was asked for. */
export interface SelectionInput {
  /** The base; default `"common"`. */
  readonly base?: string;
  /** The modules asked for, in any order, repeats allowed. */
  readonly modules?: readonly string[];
  /** The parts of the core to leave out. */
  readonly without?: readonly string[];
}

/** A module that came in because another needs it. */
export interface ImpliedModule {
  /** The module brought in. */
  readonly module: ModuleName;
  /** The module that brought it. */
  readonly by: ModuleName;
}

/** What the app is made of. */
export interface Selection {
  /** The base. */
  readonly base: BaseName;
  /** The modules, those implied included, in the table's order. */
  readonly modules: readonly ModuleName[];
  /** The parts of the core the app keeps, in the table's order. */
  readonly core: readonly CoreName[];
  /** The modules that came in because another needs them. */
  readonly implied: readonly ImpliedModule[];
}

/** Lists names for a message: `jobs, cache or sql`. */
function either(names: readonly string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/** `a`, `a and b`, `a, b and c`. */
function both(names: readonly string[]): string {
  return names.length === 1
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * Works out the app from `input`, or throws a {@link ScaffoldError} with
 * code `"unknown-name"` or `"refused-set"`.
 */
export function resolveSelection(input: SelectionInput): Selection {
  const base = input.base ?? "common";
  if (!isBaseName(base)) {
    throw new ScaffoldError(
      "unknown-name",
      `There is no base "${base}". Choose ${either(BASE_NAMES)}.`,
    );
  }
  const asked = new Set<ModuleName>();
  for (const name of input.modules ?? []) {
    if (!isModuleName(name)) {
      throw new ScaffoldError(
        "unknown-name",
        `There is no package "${name}" to add. Choose from ${MODULE_NAMES.join(", ")}, or all.`,
      );
    }
    asked.add(name);
  }
  const left = new Set<CoreName>();
  for (const name of input.without ?? []) {
    if (!isCoreName(name)) {
      throw new ScaffoldError(
        "unknown-name",
        `"${name}" cannot be left out. Only ${either(CORE_NAMES)} can.`,
      );
    }
    left.add(name);
  }

  const implied: ImpliedModule[] = [];
  const chosen = new Set(asked);
  // Until nothing more comes in: what a module brings may bring more (ui
  // brings auth, which brings sql).
  for (let grew = true; grew;) {
    grew = false;
    for (const info of MODULES) {
      if (!chosen.has(info.name)) continue;
      for (const needed of info.implies) {
        if (!chosen.has(needed)) {
          chosen.add(needed);
          implied.push({ module: needed, by: info.name });
          grew = true;
        }
      }
    }
  }
  const core = CORE_NAMES.filter((name) => !left.has(name));

  const missing = (NOT_YET_ON[base] ?? []).filter((name) => chosen.has(name));
  if (missing.length > 0) {
    throw new ScaffoldError(
      "refused-set",
      `${both(missing)} ${missing.length === 1 ? "is" : "are"} not available on the ${base} base yet. Make the app on the common base (drop --base ${base}), or leave ${missing.length === 1 ? "it" : "them"} out.`,
    );
  }

  if (chosen.has("ui") && !core.includes("security") && !chosen.has("jobs")) {
    throw new ScaffoldError(
      "refused-set",
      "The ui package shows the security console, and the jobs console when jobs is added. Without security and without jobs it has nothing to show. Add jobs (--with jobs), or keep security (drop --without security).",
    );
  }

  return {
    base,
    modules: MODULE_NAMES.filter((name) => chosen.has(name)),
    core,
    implied,
  };
}

/**
 * A short, stable name for a selection, used to find what was prepared for
 * it ahead of time: `common`, `common-without-security`, `nest+jobs+sql`.
 */
export function selectionKey(selection: Selection): string {
  const left = CORE_NAMES.filter((name) => !selection.core.includes(name));
  return [
    selection.base,
    ...left.map((name) => `-without-${name}`),
    ...selection.modules.map((name) => `+${name}`),
  ].join("");
}
