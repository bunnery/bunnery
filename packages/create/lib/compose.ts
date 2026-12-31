/**
 * The composer: from a selection, every file of the new app and its
 * `package.json`, in memory. Nothing here writes; `scaffold()` does.
 *
 * The templates are real files under the package's `templates/` folder.
 * The only values substituted are the app's name and versions, in
 * `package.json` and the Markdown files; code is copied as it is, except
 * the marked places (`// bunnery:<place>`), which the installers fill.
 */
import type { EnvSection } from "./envFile";
import type { AppScript, InstallerPart, MarkedPlace } from "./installer";
import type { Selection } from "./selection";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { renderEnv, renderEnvExample } from "./envFile";
import { ScaffoldError } from "./errors";
import { MARKED_PLACES } from "./installer";
import {
  BASE_INSTALLERS,
  CORE_INSTALLERS,
  MODULE_INSTALLERS,
} from "./installers/table";
import { selectionKey } from "./selection";
import { APP_BUN_FLOOR, THIRD_PARTY } from "./versions";

/** One file of the new app. */
export interface ScaffoldFile {
  /** Its path in the app, with `/` between folders. */
  readonly path: string;
  /** Its text. */
  readonly content: string;
}

/** The new app's `package.json`. */
export interface AppManifest {
  /** The app's package name. */
  readonly name: string;
  /** Its own version, starting at 0.1.0. */
  readonly version: string;
  /** Never published by accident. */
  readonly private: true;
  /** ES modules. */
  readonly type: "module";
  /** Its scripts. */
  readonly scripts: Readonly<Record<string, string>>;
  /** What it runs on. */
  readonly dependencies: Readonly<Record<string, string>>;
  /** What its checks need. */
  readonly devDependencies: Readonly<Record<string, string>>;
  /** The Bun it needs. */
  readonly engines: { readonly bun: string };
}

/** How the composer is run. */
export interface ComposeOptions {
  /** The app's package name. */
  readonly name: string;
  /** The bunnery version its `@bunnery/*` dependencies name. */
  readonly version: string;
  /** Whether to write `AGENTS.md`. */
  readonly agentRules: boolean;
  /** Whether to write `.env` beside `.env.example`. */
  readonly env: boolean;
  /** The templates folder; default the package's own. */
  readonly templates?: string;
}

/** Everything the new app is. */
export interface Composition {
  /** Its files, `package.json` included, sorted by path. */
  readonly files: readonly ScaffoldFile[];
  /** Its `package.json`. */
  readonly manifest: AppManifest;
  /**
   * Whether the typed client's map in the files is the one for this exact
   * app (`"shipped"`), or must be generated once its dependencies are
   * installed (`"generate"`).
   */
  readonly clientMap: "shipped" | "generate";
  /** The `.env` sections, in order. */
  readonly env: readonly EnvSection[];
  /** What to do next, in order, without repeats. */
  readonly nextSteps: readonly string[];
}

/** The package's own templates folder. */
export const TEMPLATES = fileURLToPath(
  new URL("../templates/", import.meta.url),
);

/** Where the typed client's map sits in an app. */
export const CLIENT_MAP_PATH = "src/client/api.gen.ts";

/** The folder of maps prepared for some selections, named by their key. */
export const CLIENT_MAPS = "client-maps";

/**
 * Template files stored under another name, because a tarball would lose
 * them under their own: npm drops `.gitignore`, and `bun pm pack` leaves out
 * every `bunfig.toml` (measured on Bun 1.5.0). `.gitattributes` is stored
 * the same way, so no packer's rule can drop it.
 */
const RENAMED: Readonly<Record<string, string>> = {
  gitattributes: ".gitattributes",
  gitignore: ".gitignore",
  bunfig: "bunfig.toml",
};

/** A line that is a marked place: its indent and the place's name. */
const MARKED_LINE = /^(\s*)\/\/ bunnery:([a-z-]+)\s*$/;

/** The parts of the app, in the order they are applied: base, core, modules. */
export function installersFor(selection: Selection): InstallerPart[] {
  const base = BASE_INSTALLERS[selection.base];
  if (!base) {
    throw new ScaffoldError(
      "not-available",
      `This version cannot make an app on the ${selection.base} base yet.`,
    );
  }
  const parts = [base(selection)];
  for (const name of selection.core)
    parts.push(CORE_INSTALLERS[name](selection));
  for (const name of selection.modules) {
    const installer = MODULE_INSTALLERS[name];
    if (!installer) {
      throw new ScaffoldError(
        "not-available",
        `This version cannot add ${name} yet.`,
      );
    }
    parts.push(installer(selection));
  }
  return parts;
}

/** Every file under `dir`, as paths relative to it with `/` between folders. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => statSync(join(dir, path)).isFile())
    .map((path) => path.split(sep).join("/"))
    .sort();
}

/** The path a template file is written at. */
function targetPath(path: string): string {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  return `${path.slice(0, slash + 1)}${RENAMED[name] ?? name}`;
}

/** Fills the marked places of `content` with `snippets`; throws on a place no installer knows. */
export function fillMarkedPlaces(
  content: string,
  snippets: Readonly<Record<MarkedPlace, readonly string[]>>,
  path: string,
): string {
  if (!content.includes("// bunnery:")) return content;
  const out: string[] = [];
  for (const line of content.split("\n")) {
    const match = MARKED_LINE.exec(line);
    if (!match) {
      out.push(line);
      continue;
    }
    const [, indent = "", place = ""] = match;
    if (!isMarkedPlace(place)) {
      throw new Error(`${path}: unknown marked place "${place}"`);
    }
    for (const snippet of snippets[place]) {
      out.push(...snippet.split("\n").map((part) => `${indent}${part}`));
    }
  }
  return out.join("\n");
}

/** Whether `place` is one the installers fill. */
function isMarkedPlace(place: string): place is MarkedPlace {
  return MARKED_PLACES.some((known) => known === place);
}

/** The listed third-party ranges, by package name. */
const THIRD_PARTY_RANGES: ReadonlyMap<string, string> = new Map(
  Object.entries(THIRD_PARTY),
);

/** The range a dependency is written with. */
function rangeOf(name: string, version: string): string {
  if (name.startsWith("@bunnery/")) return `^${version}`;
  const range = THIRD_PARTY_RANGES.get(name);
  if (range === undefined) {
    throw new Error(`no version is listed for ${name} (lib/versions.ts)`);
  }
  return range;
}

/** `names` as a sorted dependency map. */
function dependencyMap(
  names: Iterable<string>,
  version: string,
): Record<string, string> {
  return Object.fromEntries(
    [...new Set(names)].sort().map((name) => [name, rangeOf(name, version)]),
  );
}

/** A Markdown list of `items`, one per line. */
function list(items: readonly string[]): string {
  return items.map((item) => `- ${item}`).join("\n");
}

/** Fills a Markdown template's `{{tokens}}`. */
function fillTokens(
  content: string,
  tokens: Readonly<Record<string, string>>,
  path: string,
): string {
  return content.replaceAll(/\{\{(\w+)\}\}/g, (_, token: string) => {
    const value = tokens[token];
    if (value === undefined)
      throw new Error(`${path}: unknown token {{${token}}}`);
    return value;
  });
}

/** Composes the app `selection` describes. */
export function compose(
  selection: Selection,
  options: ComposeOptions,
): Composition {
  const templates = options.templates ?? TEMPLATES;
  const parts = installersFor(selection);

  const sources = new Map<string, string>();
  for (const part of parts) {
    for (const folder of part.templates) {
      const dir = join(templates, folder);
      for (const path of filesUnder(dir)) {
        sources.set(targetPath(path), join(dir, path));
      }
    }
  }

  /** Every part's lines for `place`, in the parts' order. */
  const linesFor = (place: MarkedPlace) =>
    parts.flatMap((part) => part.snippets?.[place] ?? []);
  const snippets: Record<MarkedPlace, string[]> = {
    imports: linesFor("imports"),
    open: linesFor("open"),
    install: linesFor("install"),
    env: linesFor("env"),
    "auth-options": linesFor("auth-options"),
    "test-imports": linesFor("test-imports"),
    "test-env": linesFor("test-env"),
  };

  const scripts: Record<string, AppScript> = {};
  for (const part of parts) Object.assign(scripts, part.scripts);
  const env = parts.flatMap((part) => (part.env ? [part.env] : []));
  const layout = parts.flatMap((part) => part.layout ?? []);
  const tokens: Record<string, string> = {
    name: options.name,
    version: options.version,
    // The command that makes another app on the same base.
    create:
      selection.base === "common"
        ? "bun create bunnery"
        : `bun create bunnery --base ${selection.base}`,
    // What Ctrl-C or a SIGTERM does, and the exit status it ends with.
    stopping:
      selection.base === "nest"
        ? "Ctrl-C or a SIGTERM stops the server, then runs each module's `onApplicationShutdown`, where what the app opened (workers, caches, the database) closes. Nest then ends the process with the same signal, so the exit status is 143 (128 + 15, the usual status after a SIGTERM), not a crash."
        : "Ctrl-C or a SIGTERM stops the server, then closes what the app opened (workers, caches, the database) in `src/lifecycle.ts`, and exits with status 0.",
    packages: list(parts.flatMap((part) => part.packages ?? [])),
    layout: list(layout),
    rules: list(parts.flatMap((part) => part.rules ?? [])),
    scripts: Object.entries(scripts)
      .map(([name, script]) => `| \`bun run ${name}\` | ${script.about} |`)
      .join("\n"),
  };

  const key = selectionKey(selection);
  const map = join(templates, CLIENT_MAPS, `${key}.gen.ts`);
  let clientMap: Composition["clientMap"] = "generate";
  try {
    if (sources.has(CLIENT_MAP_PATH) && statSync(map).isFile()) {
      sources.set(CLIENT_MAP_PATH, map);
      clientMap = "shipped";
    }
  } catch {
    // No map prepared for this selection: it is generated after the install.
  }

  const files: ScaffoldFile[] = [];
  for (const [path, source] of sources) {
    if (path === "AGENTS.md" && !options.agentRules) continue;
    let content = readFileSync(source, "utf8");
    if (path.endsWith(".md")) content = fillTokens(content, tokens, path);
    else if (path.endsWith(".ts"))
      content = fillMarkedPlaces(content, snippets, path);
    files.push({ path, content });
  }

  const manifest: AppManifest = {
    name: options.name,
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: Object.fromEntries(
      Object.entries(scripts).map(([name, script]) => [name, script.command]),
    ),
    dependencies: dependencyMap(
      parts.flatMap((part) => part.dependencies ?? []),
      options.version,
    ),
    devDependencies: dependencyMap(
      parts.flatMap((part) => part.devDependencies ?? []),
      options.version,
    ),
    engines: { bun: APP_BUN_FLOOR },
  };
  files.push(
    { path: "package.json", content: `${JSON.stringify(manifest, null, 2)}\n` },
    { path: ".env.example", content: renderEnvExample(env) },
  );
  if (options.env) files.push({ path: ".env", content: renderEnv(env) });
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  return {
    files,
    manifest,
    clientMap,
    env,
    // What the app needs before it starts comes first.
    nextSteps: [
      ...new Set([
        ...parts.flatMap((part) => part.setup ?? []),
        ...parts.flatMap((part) => part.nextSteps ?? []),
      ]),
    ],
  };
}
