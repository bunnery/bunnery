/**
 * The process `--arktype-precompile` compiles in (`arktypePrecompile.ts`):
 * reads a {@link PrecompileRequest} as JSON on stdin, loads the app's
 * `@ark/aot` from the directory it names, and writes a
 * {@link PrecompileResponse} as JSON on stdout. It is started in this
 * package's directory, so no `bunfig.toml` of the app's (and no preload of
 * `@ark/aot`'s Bun plugin) applies. Importing it runs nothing.
 */
import { dirname } from "node:path";
import process from "node:process";
import type {
  PrecompileRequest,
  PrecompileResponse,
} from "./arktypePrecompile";
import { readPrecompileRequest } from "./arktypePrecompile";

/** One of `@ark/aot`'s diagnostics: printed as JSON, never read. */
type Diagnostic = string | number | boolean | object | null;

/** The part of `@ark/aot`'s root this uses. */
interface ArkAotModule {
  /** Compiles one module's source; `id` is its absolute path. */
  readonly precompileModule: (
    source: string,
    id: string,
    host: object,
    options?: { readonly cwd: string; readonly inline: boolean },
  ) => {
    /** The compiled module. */
    readonly code: string;
    /** What it could not compile, or warns about. */
    readonly diagnostics: readonly Diagnostic[];
  };
  /** A host that reads the app's files from disk. */
  readonly createNodeHost: (options?: { readonly cwd: string }) => object;
}

/**
 * Whether a module is `@ark/aot`'s root: its `precompileModule` and
 * `createNodeHost` are functions. Their signatures cannot be checked here;
 * the module is trusted by its name, as the import resolved it.
 */
function isArkAotModule(value: unknown): value is ArkAotModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "precompileModule" in value &&
    typeof value.precompileModule === "function" &&
    "createNodeHost" in value &&
    typeof value.createNodeHost === "function"
  );
}

/** `value` as `@ark/aot`'s root, or `undefined` (see {@link isArkAotModule}). */
function readArkAotModule(value: unknown): ArkAotModule | undefined {
  return isArkAotModule(value) ? value : undefined;
}

/** Compiles the request's module with the app's `@ark/aot`. */
export async function compileArktypeModule(
  request: PrecompileRequest,
): Promise<PrecompileResponse> {
  const version = request.aotVersion;
  const entry = Bun.resolveSync("@ark/aot", request.aotDirectory);
  const loaded = readArkAotModule(await import(entry));
  if (loaded === undefined)
    return {
      error: `@ark/aot ${version} has no precompileModule or createNodeHost; --arktype-precompile was built against @ark/aot 3.0`,
    };
  const cwd = dirname(request.path);
  const result = loaded.precompileModule(
    request.code,
    request.path,
    loaded.createNodeHost({ cwd }),
    // Virtual modules inline, so the file stands alone.
    { cwd, inline: true },
  );
  if (result.diagnostics.length > 0)
    return {
      error: `@ark/aot ${version} could not compile the arktype module: ${result.diagnostics.map((item) => JSON.stringify(item)).join("; ")}`,
    };
  // What still reads arktype itself would carry its parser into a bundle.
  if (/\bfrom "arktype"|\btype\.raw\(|\bscope\(/.test(result.code))
    return {
      error: `@ark/aot ${version} left part of the arktype module uncompiled; write it without --arktype-precompile`,
    };
  // The import @ark/aot leaves for arktype's own effects, as its bundler
  // plugins resolve it in a standalone build: to the runtime, which is all
  // the compiled validators need.
  const compiled = result.code.replace(
    /^import "arktype";$/m,
    'import "arktype/runtime";',
  );
  return { code: compiled.endsWith("\n") ? compiled : `${compiled}\n` };
}

/** Answers the request on stdin, on stdout. */
async function main(): Promise<void> {
  const request = readPrecompileRequest(JSON.parse(await Bun.stdin.text()));
  let response: PrecompileResponse;
  try {
    response =
      request === undefined
        ? { error: "the compiling process was sent no request" }
        : await compileArktypeModule(request);
  } catch (error) {
    response = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  process.stdout.write(JSON.stringify(response));
}

if (import.meta.main) void main();
