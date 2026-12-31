#!/usr/bin/env bun
/**
 * Builds this package's declarations: `dts/` from `lib/` with the shared
 * `scripts/build-declarations.ts`, then the declarations of the docs viewer's
 * embed entries (`./docs/embed` and `./docs/embed/*`) under `dts/app/`, and
 * verifies the whole tree.
 *
 * ```bash
 * bun run build:types                            # from the package; also runs on `prepack`
 * bun scripts/build-declarations-embed.ts --verify   # check an existing dts/ without rebuilding
 * ```
 *
 * The embed entries run as TSX source in a host's bundler (`default` points
 * into `app/`), and their types used to be that source too. A host that
 * type-checks with its own `tsc` then checked @bunnery/ui's source under the
 * host's options, where `skipLibCheck` does not reach: TypeScript 6.0 refuses
 * the screens' CSS side-effect imports (TS2882) and the `.ts` specifiers
 * (TS5097). So their `types` point at declarations generated here instead:
 *
 * 1. TypeScript 7's `tsc` (the `emitter` the shared script uses) emits the
 *    entry modules under the app's own `tsconfig.json`, with the app's
 *    `*.css` declaration, into a temporary directory;
 * 2. only the declarations the entries reach are kept, written under
 *    `dts/app/` at their `app/` paths, with their maps;
 * 3. each CSS side-effect import is removed (a declaration has no use for a
 *    stylesheet, and a host's checker would refuse it), and every relative
 *    specifier is made explicit (`.js`, `/index.js`), pointing a declaration
 *    of `lib/` at its `dts/` mirror rather than at a second copy.
 *
 * The verify step is the shared script's (explicit specifiers, published map
 * sources, existing `exports` targets, no undeclared import, optional peers
 * only behind the entries that list them in `consumer-check.json`), plus the
 * two rules above. The shared script stays identical to the other packages'
 * copies; this one exists because only @bunnery/ui ships declarations of
 * `app/`.
 */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { PlatformPath } from "node:path";
import path, { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import type { Manifest } from "./build-declarations";
import {
  build,
  emitter,
  mapSourcePath,
  moduleSpecifiers,
  slashed,
  verify,
} from "./build-declarations";

/** The package root; this script lives in `<root>/scripts`. */
const PACKAGE_ROOT = resolve(import.meta.dir, "..");

/** The declarations directory, `tsconfig.build.json`'s `outDir`. */
const OUT_DIR = join(PACKAGE_ROOT, "dts");

/** The prefix of the folder in the package the embed's declarations are emitted into first (`.gitignore` lists it). */
export const EMBED_WORK_PREFIX = "embed-dts-";

/** The `exports` keys whose declarations are generated here. */
export const EMBED_KEY = /^\.\/docs\/embed(?:\/|$)/;

/**
 * A whole CSS side-effect import statement in a declaration. It is replaced
 * by an empty line, so the declaration map's line numbers still hold.
 */
const CSS_IMPORT = /^import\s+["'][^"']+\.css["'];?[ \t]*$/gm;

/** The `exports` entries generated here: key -> source (`./app/...`). */
export async function embedEntries(): Promise<Map<string, string>> {
  const manifest = (await Bun.file(
    join(PACKAGE_ROOT, "package.json"),
  ).json()) as Manifest;
  const entries = new Map<string, string>();
  for (const [key, entry] of Object.entries(manifest.exports ?? {})) {
    if (!EMBED_KEY.test(key) || typeof entry === "string") continue;
    const source = entry.default;
    if (source?.startsWith("./app/")) entries.set(key, source);
  }
  return entries;
}

/** Where the declaration of `source` (`./app/docs/embed.ts`) is written: `./dts/app/docs/embed.d.ts`. */
export function declarationOf(source: string): string {
  return `./dts/${source.replace(/^\.\//, "").replace(/\.tsx?$/, ".d.ts")}`;
}

/** The emitted declaration a relative specifier names, or `null`. */
function target(fromDir: string, specifier: string): string | null {
  const base = resolve(fromDir, specifier).replace(
    /(?:\.d)?\.(?:ts|tsx|js|jsx)$/,
    "",
  );
  for (const candidate of [`${base}.d.ts`, join(base, "index.d.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** The path functions the two below use: the system's, or a test's `win32`. */
type PathOf = Pick<
  PlatformPath,
  "dirname" | "isAbsolute" | "join" | "relative" | "resolve" | "sep"
>;

/**
 * A relative `.js` specifier from `fromFile`'s directory to the declaration
 * `to`, with `/` between its segments on every system, as an import
 * specifier must be.
 */
export function specifierTo(
  fromFile: string,
  to: string,
  on: PathOf = path,
): string {
  const spec = slashed(on.relative(on.dirname(fromFile), to), on.sep).replace(
    /\.d\.ts$/,
    ".js",
  );
  return spec.startsWith(".") ? spec : `./${spec}`;
}

/**
 * A declaration map's source, re-aimed from the emitted `file` to where it
 * is written, `dest`: relative, with `/` between its segments, as a source
 * map's `sources` are. The source may be relative to `file`'s folder or a
 * `file:` URL, which TypeScript writes when no relative path reaches it
 * ({@link mapSourcePath}).
 */
export function mapSourceFor(
  dest: string,
  file: string,
  source: string,
  on: PathOf = path,
): string {
  return slashed(
    on.relative(on.dirname(dest), mapSourcePath(on.dirname(file), source, on)),
    on.sep,
  );
}

/**
 * Whether `file` is inside the directory `dir`, both the system's paths: a
 * test of `${dir}/` would miss every Windows path, whose separator is `\`.
 */
export function isInside(
  dir: string,
  file: string,
  on: PathOf = path,
): boolean {
  const rel = on.relative(dir, file);
  return rel !== "" && !rel.startsWith("..") && !on.isAbsolute(rel);
}

/**
 * Where the declaration `file`, emitted under `emitted`, is written in
 * `outDir`: `<emitted>/app/x.d.ts` at `<outDir>/app/x.d.ts`, and
 * `<emitted>/lib/x.d.ts` at `<outDir>/x.d.ts`, the declarations of `lib/`
 * being `outDir`'s own; `null` for anything else.
 */
export function destinationOf(
  emitted: string,
  outDir: string,
  file: string,
  on: PathOf = path,
): string | null {
  const app = on.join(emitted, "app");
  const lib = on.join(emitted, "lib");
  if (isInside(app, file, on))
    return on.join(outDir, "app", on.relative(app, file));
  if (isInside(lib, file, on)) return on.join(outDir, on.relative(lib, file));
  return null;
}

/** What {@link emitEmbedDeclarations} wrote. */
export interface EmbedEmit {
  /** The declarations written under `<outDir>/app/`, absolute. */
  files: string[];
  /** The declarations of `lib/` they reach, in `<outDir>`, absolute. */
  lib: string[];
}

/**
 * Emits the embed entries' declarations into `<outDir>/app/`, beside the
 * declarations of `lib/` that must already be in `outDir`. `maps: false`
 * leaves out the `.d.ts.map`s (a scan needs none). Throws on a `tsc` error,
 * and on a declaration that reaches a `lib/` module with no declaration in
 * `outDir`.
 */
export async function emitEmbedDeclarations(
  outDir: string,
  { maps = true }: { maps?: boolean } = {},
): Promise<EmbedEmit> {
  const sources = [...(await embedEntries()).values()];
  // In the package, not the system's temporary folder: on Windows that is
  // often another drive, which no relative path reaches, so every map's
  // source would come back from tsc as a `file:` URL. Gitignored, and
  // removed below.
  const work = await mkdtemp(join(PACKAGE_ROOT, EMBED_WORK_PREFIX));
  const emitted = join(work, "out");
  try {
    const config = {
      extends: join(PACKAGE_ROOT, "app", "tsconfig.json"),
      compilerOptions: {
        rootDir: PACKAGE_ROOT,
        declaration: true,
        declarationMap: maps,
        emitDeclarationOnly: true,
        noEmit: false,
        sourceMap: false,
        outDir: emitted,
        // The app's config names Bun's types for its tests; the screens use
        // no Bun global, and their declarations must not either.
        types: [],
      },
      include: [],
      files: [
        ...sources.map((s) => join(PACKAGE_ROOT, s)),
        // The app's `declare module "*.css"`, for the emit only.
        join(PACKAGE_ROOT, "app", "kit", "env.d.ts"),
      ],
    };
    const configPath = join(work, "tsconfig.json");
    await writeFile(configPath, JSON.stringify(config, null, 2));
    const { tsc, version } = emitter();
    const result = Bun.spawnSync({
      cmd: [process.execPath, tsc, "-p", configPath, "--pretty", "false"],
      cwd: PACKAGE_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (result.exitCode !== 0) {
      throw new Error(
        `tsc ${version} (the docs embed's declarations) failed:\n${result.stdout.toString()}${result.stderr.toString()}`,
      );
    }

    const emittedLib = join(emitted, "lib");
    /** Emitted declaration -> where it is written. */
    const destination = (file: string): string | null =>
      destinationOf(emitted, outDir, file);

    const files: string[] = [];
    const lib = new Set<string>();
    const queue = sources.map((s) =>
      join(emitted, s.replace(/^\.\//, "").replace(/\.tsx?$/, ".d.ts")),
    );
    const seen = new Set<string>();
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const dest = destination(file);
      if (dest === null) throw new Error(`${file} is outside app/ and lib/`);
      if (isInside(emittedLib, file)) {
        // `lib/` is declared once, by `tsconfig.build.json`, in `dts/`.
        if (!existsSync(dest))
          throw new Error(
            `${relative(outDir, dest)} is missing: the docs embed reaches ${relative(emitted, file)}, which tsconfig.build.json did not declare`,
          );
        lib.add(dest);
        continue;
      }
      let text = (await readFile(file, "utf8")).replace(CSS_IMPORT, "");
      // Back to front, so an edit never moves the offsets of one still to come.
      for (const spec of moduleSpecifiers(text, file).reverse()) {
        if (spec.kind === "reference" || !spec.text.startsWith(".")) continue;
        const reached = target(dirname(file), spec.text);
        if (reached === null)
          throw new Error(
            `${relative(emitted, file)}: "${spec.text}" names no emitted declaration`,
          );
        queue.push(reached);
        const reachedDest = destination(reached);
        if (reachedDest === null)
          throw new Error(`${reached} is outside app/ and lib/`);
        text =
          text.slice(0, spec.start) +
          specifierTo(dest, reachedDest) +
          text.slice(spec.end);
      }
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, text);
      files.push(dest);
      if (!maps) continue;
      const map = (await Bun.file(`${file}.map`).json()) as {
        sources: string[];
      };
      map.sources = map.sources.map((source) =>
        mapSourceFor(dest, file, source),
      );
      await writeFile(`${dest}.map`, JSON.stringify(map));
    }
    return { files: files.sort(), lib: [...lib].sort() };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Every `.d.ts` under `dir`. */
function declarationsUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".d.ts"))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/**
 * What would make the embed's declarations unusable for a host, one line per
 * problem: an `exports` entry whose `types` is not its generated declaration
 * or is missing, a CSS import, or a specifier naming a `.ts` source.
 */
export async function verifyEmbed(outDir: string): Promise<string[]> {
  const problems: string[] = [];
  const manifest = (await Bun.file(
    join(PACKAGE_ROOT, "package.json"),
  ).json()) as Manifest & {
    exports: Record<string, Record<string, string>>;
  };
  for (const [key, source] of await embedEntries()) {
    const types = manifest.exports[key]?.types;
    if (types !== declarationOf(source))
      problems.push(
        `exports["${key}"].types is ${types}, not ${declarationOf(source)}`,
      );
    else if (!existsSync(join(outDir, types.replace(/^\.\/dts\//, ""))))
      problems.push(`exports["${key}"].types -> ${types} was not generated`);
  }
  for (const file of declarationsUnder(join(outDir, "app"))) {
    const text = await readFile(file, "utf8");
    for (const spec of moduleSpecifiers(text, file)) {
      if (spec.text.endsWith(".css"))
        problems.push(
          `${relative(PACKAGE_ROOT, file)}: imports "${spec.text}"`,
        );
      else if (/\.tsx?$/.test(spec.text))
        problems.push(
          `${relative(PACKAGE_ROOT, file)}: "${spec.text}" names a source, not a declaration`,
        );
    }
  }
  return problems;
}

if (import.meta.main) {
  const outName = relative(PACKAGE_ROOT, OUT_DIR);
  if (!process.argv.includes("--verify")) {
    const rewritten = await build(OUT_DIR);
    const embed = await emitEmbedDeclarations(OUT_DIR);
    console.log(
      `emitted ${declarationsUnder(OUT_DIR).length - embed.files.length} declarations of lib/ and ${embed.files.length} of the docs embed (reaching ${embed.lib.length} of lib/) into ${outName}/ with TypeScript ${emitter().version} ` +
        `(${rewritten} relative specifiers made explicit)`,
    );
  } else if (!existsSync(OUT_DIR)) {
    console.error(`${outName}/ does not exist; run \`bun run build:types\``);
    process.exit(1);
  }
  const problems = [
    ...(await verify(OUT_DIR)),
    ...(await verifyEmbed(OUT_DIR)),
  ];
  if (problems.length > 0) {
    console.error(`${outName}/ is not publishable:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(
    `${outName}/ verified: explicit specifiers, published map sources, existing exports targets, no undeclared imports, optional peers only behind entries that declare them, the docs embed's declarations free of CSS and source specifiers`,
  );
}
