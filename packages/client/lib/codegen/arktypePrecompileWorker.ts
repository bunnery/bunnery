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

/** The part of `@ark/aot`'s root this uses. */
interface ArkAotModule {
  /** Compiles one module's source; `id` is its absolute path. */
  readonly precompileModule: (
    source: string,
    id: string,
    host: unknown,
    options?: Readonly<Record<string, unknown>>,
  ) => {
    /** The compiled module. */
    readonly code: string;
    /** What it could not compile, or warns about. */
    readonly diagnostics: readonly unknown[];
  };
  /** A host that reads the app's files from disk. */
  readonly createNodeHost: (
    options?: Readonly<Record<string, unknown>>,
  ) => unknown;
}

/** Compiles the request's module with the app's `@ark/aot`. */
export async function compileArktypeModule(
  request: PrecompileRequest,
): Promise<PrecompileResponse> {
  const version = request.aotVersion;
  const entry = Bun.resolveSync("@ark/aot", request.aotDirectory);
  const loaded = (await import(entry)) as Partial<ArkAotModule>;
  if (
    typeof loaded.precompileModule !== "function" ||
    typeof loaded.createNodeHost !== "function"
  )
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
  const request = JSON.parse(await Bun.stdin.text()) as PrecompileRequest;
  let response: PrecompileResponse;
  try {
    response = await compileArktypeModule(request);
  } catch (error) {
    response = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  process.stdout.write(JSON.stringify(response));
}

if (import.meta.main) void main();
