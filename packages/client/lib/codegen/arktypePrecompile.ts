/**
 * `--arktype-precompile`: the arktype module written already compiled, by
 * the app's own `@ark/aot`. The plain module (`./arktype`) parses each
 * definition when it loads and carries arktype's parser into a bundle; the
 * precompiled one holds standalone validators on `arktype/runtime`, which
 * is all a bundle then needs of arktype.
 *
 * `@ark/aot` pins the one arktype it compiles for, and the compiled module
 * runs only on that arktype, so both are read from the app (resolved from
 * the module's directory, as its imports will be) and must match exactly:
 * {@link findArkAot} refuses otherwise, naming what it found and what it
 * needs. The versions go in the module's header, so `generate --check`
 * reports the file stale when either changes.
 *
 * Nothing here imports `@ark/aot` or arktype: @bunnery/client depends on
 * neither. Only this flag loads them, from the app, in a process of its own
 * (`arktypePrecompileWorker.ts`).
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { precompiledHeader } from "./arktype";
import { isDocObject, readDocument } from "./json";

/** The app's `@ark/aot` and arktype, ready to compile with. */
export interface ArkAot {
  /** `@ark/aot`'s version. */
  readonly aotVersion: string;
  /** arktype's version, the one `@ark/aot` pins. */
  readonly arktypeVersion: string;
  /** `@ark/aot`'s package directory, real (symlinks followed). */
  readonly aotDirectory: string;
}

/** A `package.json`'s `version` and `peerDependencies`, or `undefined` when it cannot be read. */
function readManifest(file: string):
  | {
      readonly version: string;
      readonly peerDependencies: Readonly<Record<string, string>>;
    }
  | undefined {
  try {
    const parsed = readDocument(JSON.parse(readFileSync(file, "utf8")));
    if (!isDocObject(parsed) || typeof parsed.version !== "string")
      return undefined;
    const peers: Record<string, string> = {};
    if (isDocObject(parsed.peerDependencies))
      for (const [name, range] of Object.entries(parsed.peerDependencies))
        if (typeof range === "string") peers[name] = range;
    return { version: parsed.version, peerDependencies: peers };
  } catch {
    return undefined;
  }
}

/**
 * The directory of package `name` as a module in `from` resolves it: the
 * first `node_modules/<name>` up the tree, real; `undefined` when none.
 */
function packageDirectory(name: string, from: string): string | undefined {
  for (let directory = from; ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", name);
    if (existsSync(join(candidate, "package.json")))
      return realpathSync(candidate);
    if (dirname(directory) === directory) return undefined;
  }
}

/**
 * Finds the app's `@ark/aot` and checks that its arktype is the one it
 * pins, both resolved from `from` (the module's directory) up.
 *
 * @returns The two, or why they cannot compile the module: a sentence for
 *   the command to print, naming the versions found and the ones needed.
 */
export function findArkAot(from: string): ArkAot | string {
  const aotDirectory = packageDirectory("@ark/aot", from);
  const aot =
    aotDirectory === undefined
      ? undefined
      : readManifest(join(aotDirectory, "package.json"));
  if (aotDirectory === undefined || aot === undefined)
    return "--arktype-precompile compiles with the app's own @ark/aot, and none is installed: add @ark/aot and the arktype version it pins (bun add -d @ark/aot, then the arktype its peerDependencies name)";
  const pinned = aot.peerDependencies.arktype;
  if (pinned === undefined || !/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(pinned))
    return `--arktype-precompile needs an @ark/aot that pins one arktype version; @ark/aot ${aot.version} asks for arktype "${pinned ?? "(nothing)"}"`;
  // arktype as @ark/aot sees it, which is the app's: it is a peer.
  const arktypeDirectory = packageDirectory("arktype", aotDirectory);
  const arktype =
    arktypeDirectory === undefined
      ? undefined
      : readManifest(join(arktypeDirectory, "package.json"));
  if (arktype === undefined)
    return `--arktype-precompile needs arktype ${pinned}, the version @ark/aot ${aot.version} pins, and none is installed: bun add arktype@${pinned}`;
  if (arktype.version !== pinned)
    return `--arktype-precompile needs arktype ${pinned}, the version @ark/aot ${aot.version} pins, and found arktype ${arktype.version}: install arktype@${pinned}, or the @ark/aot release that pins ${arktype.version}`;
  return { aotVersion: aot.version, arktypeVersion: pinned, aotDirectory };
}

/** What the compiling process is sent, as JSON on its stdin. */
export interface PrecompileRequest {
  /** The plain module's source, its header already naming the versions. */
  readonly code: string;
  /** Where the module will be written, absolute. */
  readonly path: string;
  /** `@ark/aot`'s version, for its messages. */
  readonly aotVersion: string;
  /** `@ark/aot`'s package directory, to load it from. */
  readonly aotDirectory: string;
}

/** What the compiling process answers, as JSON on its stdout. */
export type PrecompileResponse =
  | {
      /** The compiled module. */
      readonly code: string;
    }
  | {
      /** Why it could not compile it. */
      readonly error: string;
    };

/** A compiling process's answer, or `undefined` when it is not one. */
function readPrecompileResponse(
  value: unknown,
): PrecompileResponse | undefined {
  const read = readDocument(value);
  if (!isDocObject(read)) return undefined;
  if (typeof read.code === "string") return { code: read.code };
  if (typeof read.error === "string") return { error: read.error };
  return undefined;
}

/**
 * A compiling process's request, or `undefined` when it is not one.
 *
 * @param value The request's parsed JSON.
 */
export function readPrecompileRequest(
  value: unknown,
): PrecompileRequest | undefined {
  const read = readDocument(value);
  if (
    !isDocObject(read) ||
    typeof read.code !== "string" ||
    typeof read.path !== "string" ||
    typeof read.aotVersion !== "string" ||
    typeof read.aotDirectory !== "string"
  )
    return undefined;
  return {
    code: read.code,
    path: read.path,
    aotVersion: read.aotVersion,
    aotDirectory: read.aotDirectory,
  };
}

/** The process that compiles, run by {@link precompileArktype}. */
const WORKER = join(import.meta.dir, "arktypePrecompileWorker.ts");

/**
 * Compiles the plain arktype module `code`, to be written at `path`, with
 * the app's `@ark/aot` ({@link findArkAot}).
 *
 * It compiles in a Bun process of its own, started in this package's
 * directory, so the app's `bunfig.toml` is not read: an app that preloads
 * `@ark/aot`'s Bun plugin (`Bun.plugin(precompile())`) has every
 * `import "arktype"` answered with arktype's runtime, which `@ark/aot`
 * itself cannot load on.
 *
 * @returns The compiled module's source, ending in a newline.
 * @throws Error when `@ark/aot` cannot load or reports a problem, with its
 *   message.
 */
export async function precompileArktype(
  code: string,
  path: string,
  aot: ArkAot,
): Promise<string> {
  const request: PrecompileRequest = {
    code: precompiledHeader(code, {
      aot: aot.aotVersion,
      arktype: aot.arktypeVersion,
    }),
    path,
    aotVersion: aot.aotVersion,
    aotDirectory: aot.aotDirectory,
  };
  const child = Bun.spawn([process.execPath, WORKER], {
    cwd: import.meta.dir,
    stdin: new Blob([JSON.stringify(request)]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  let response: PrecompileResponse | undefined;
  try {
    response = readPrecompileResponse(JSON.parse(stdout));
  } catch {
    response = undefined;
  }
  if (response === undefined || status !== 0)
    throw new Error(
      `@ark/aot ${aot.aotVersion} could not compile the arktype module: ${
        response !== undefined && "error" in response
          ? response.error
          : stderr.trim() || `its process exited with ${status}`
      }`,
    );
  if ("error" in response) throw new Error(response.error);
  return response.code;
}
