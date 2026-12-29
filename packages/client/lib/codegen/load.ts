/**
 * Where the generator's documents come from: a URL,
 * files, or a module imported in process.
 *
 * - **A URL** serving one OpenAPI document (JSON or YAML), or the dev
 *   endpoint's `{ hash, openapi, asyncapi }` (@bunnery/common's
 *   `/__bun/types`). Nothing here depends on the endpoint's code: it reads
 *   what the URL answers.
 * - **Files**: an OpenAPI document, and optionally an AsyncAPI one, as JSON
 *   or YAML (by extension: `.yaml`/`.yml` is YAML, anything else JSON).
 * - **A module**: imported, and its export read as a router (documented in
 *   process with @bunnery/common's `generateOpenApi` and `generateAsyncApi`), an
 *   OpenAPI document, a `generateOpenApi` result, `{ openapi, asyncapi }`,
 *   an object with a `router`, or a function returning any of those. So CI
 *   needs no running server.
 */
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { readCause } from "../errors";
import type { DocObject, DocValue } from "./json";
import type { CodegenWarning } from "./openapi";
import type { ListedRouteLike } from "./zodDrops";
import { isDocObject, readDocument as readDocValue } from "./json";
import { routeDropWarnings } from "./zodDrops";

/** Where to read the documents from: one of a URL, files or a module. */
export type DocumentSource =
  | {
      /** The URL: a document, or the dev endpoint's `{ hash, openapi, asyncapi }`. */
      readonly url: string;
      /** Request headers (a token, say). Default: none. */
      readonly headers?: Readonly<Record<string, string>>;
    }
  | {
      /** The OpenAPI document's path (JSON, or YAML by extension). */
      readonly openapi: string;
      /** The AsyncAPI document's path, read for the hash. Default: none. */
      readonly asyncapi?: string;
    }
  | {
      /** The module's path. */
      readonly module: string;
      /** The export to read. Default: `"default"`. */
      readonly export?: string;
    };

/** The documents read from a {@link DocumentSource}. */
export interface LoadedDocuments {
  /** The OpenAPI document. */
  readonly openapi: object;
  /** The AsyncAPI document, when the source had one. */
  readonly asyncapi?: object;
  /** What producing the documents reported (`generateOpenApi`'s warnings, for a module). */
  readonly warnings: readonly CodegenWarning[];
}

/**
 * An AsyncAPI file read alone (`--asyncapi <file> --include asyncapi`, or a
 * targets file's `"asyncapi"` without `"openapi"`): a channels-only client.
 * Kept apart from {@link DocumentSource}, whose sources always yield an
 * OpenAPI document.
 */
export interface AsyncApiFileSource {
  /** The AsyncAPI document's path (JSON, or YAML by extension). */
  readonly asyncapiFile: string;
}

/** The document options a module's router is documented with: the dev sync's example's. */
const MODULE_DOCUMENT_INFO = { title: "API", version: "1" } as const;

/** What @bunnery/common's documents entry provides, as far as the loader uses it. */
interface DocsModule {
  /** `generateOpenApi(router, options)`. */
  readonly generateOpenApi: (
    router: object,
    options: { title: string; version: string },
  ) => {
    /** The document. */
    document: object;
    /** Its warnings. */
    warnings: readonly {
      /** The warning's stage. */
      stage: string;
      /** The warning. */
      message: string;
      /** The route's key, when it has one. */
      route?: string;
    }[];
  };
  /** `generateAsyncApi(router, options)`. */
  readonly generateAsyncApi?: (
    router: object,
    options: { title: string; version: string },
  ) => {
    /** The document. */
    document: object;
  };
}

/** Whether `value` is a plain object: not `null`, not an array, not a function. */
function isPlainObject(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether `value` is an OpenAPI document: an object with a string `openapi`. */
function isOpenApi(value: unknown): value is object {
  return (
    isPlainObject(value) &&
    "openapi" in value &&
    typeof value.openapi === "string"
  );
}

/** Whether `value` is something a router-documenting generator takes: it lists its routes. */
function isRouter(value: unknown): value is object {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "routes" in value &&
    typeof value.routes === "function"
  );
}

/**
 * Whether a module is @bunnery/common's documents entry: its
 * `generateOpenApi` (and `generateAsyncApi`, when present) are functions.
 * Their signatures cannot be checked here; the module is trusted by its name,
 * as the import resolved it.
 */
function isDocsModule(value: unknown): value is DocsModule {
  return (
    isPlainObject(value) &&
    "generateOpenApi" in value &&
    typeof value.generateOpenApi === "function" &&
    (!("generateAsyncApi" in value) ||
      value.generateAsyncApi === undefined ||
      typeof value.generateAsyncApi === "function")
  );
}

/** `listRoutes`, as far as the loader calls it. */
type ListRoutes = (
  router: object,
  options: object,
) => readonly ListedRouteLike[];

/**
 * Whether a module is @bunnery/common's root: its `listRoutes` is a function.
 * Its signature cannot be checked here; the module is trusted by its name,
 * as the import resolved it.
 */
function isCommonModule(
  value: unknown,
): value is { readonly listRoutes: ListRoutes } {
  return (
    isPlainObject(value) &&
    "listRoutes" in value &&
    typeof value.listRoutes === "function"
  );
}

/** `value` as @bunnery/common's documents entry, or `undefined` (see {@link isDocsModule}). */
function readDocsModule(value: unknown): DocsModule | undefined {
  return isDocsModule(value) ? value : undefined;
}

/** `value` as @bunnery/common's root, or `undefined` (see {@link isCommonModule}). */
function readCommonModule(
  value: unknown,
): { readonly listRoutes: ListRoutes } | undefined {
  return isCommonModule(value) ? value : undefined;
}

/** An imported module's namespace, as an object (an empty one for anything else). */
function readModule(value: unknown): object {
  return typeof value === "object" && value !== null ? value : {};
}

/** Parses a document's text: YAML when `yaml`, JSON otherwise. */
function parseDocument(
  text: string,
  yaml: boolean,
  where: string,
): DocValue | undefined {
  try {
    return readDocValue(yaml ? Bun.YAML.parse(text) : JSON.parse(text));
  } catch (error) {
    throw new Error(
      `${where}: not valid ${yaml ? "YAML" : "JSON"} (${readCause(error).message})`,
      { cause: error },
    );
  }
}

/** Reads a document file. */
async function readDocumentFile(path: string): Promise<DocObject> {
  const extension = extname(path).toLowerCase();
  const value = parseDocument(
    await readFile(path, "utf8"),
    extension === ".yaml" || extension === ".yml",
    path,
  );
  if (!isDocObject(value)) throw new Error(`${path}: not a document object`);
  return value;
}

/**
 * Imports @bunnery/common's documents entry: the module's own copy first (the
 * one its router was built with), else the one this package resolves.
 */
async function importDocs(modulePath: string): Promise<DocsModule> {
  const specifier = "@bunnery/common/lib/docs";
  let resolved: string | undefined;
  try {
    resolved = Bun.resolveSync(specifier, dirname(modulePath));
  } catch {
    resolved = undefined;
  }
  try {
    const docs = readDocsModule(await import(resolved ?? specifier));
    if (docs === undefined)
      throw new Error(`${specifier} has no generateOpenApi`);
    return docs;
  } catch (error) {
    throw new Error(
      `--module: documenting a router needs @bunnery/common (an optional peer of @bunnery/client), which did not load: ${readCause(error).message}`,
      { cause: error },
    );
  }
}

/**
 * @bunnery/common's `listRoutes`, from the copy the module resolves (the one its
 * router was built with); `undefined` when it does not load, which leaves
 * the zod drops unreported rather than failing the generation.
 */
async function importListRoutes(
  modulePath: string,
): Promise<((router: object) => readonly ListedRouteLike[]) | undefined> {
  const specifier = "@bunnery/common";
  try {
    const common = readCommonModule(
      await import(Bun.resolveSync(specifier, dirname(modulePath))),
    );
    if (common === undefined) return undefined;
    const listRoutes = common.listRoutes;
    // Its own warnings are the document's, which `generateOpenApi` reported.
    const quiet = { log: () => {}, warn: () => {}, error: () => {} };
    return (router) => listRoutes(router, { logger: quiet });
  } catch {
    return undefined;
  }
}

/** The route keys a document holds: its operations' `x-bun-route-key`s. */
function documentedKeys(document: object): Set<string> {
  const keys = new Set<string>();
  const read = readDocValue(document);
  const paths = isDocObject(read) ? read.paths : undefined;
  if (!isDocObject(paths)) return keys;
  for (const item of Object.values(paths)) {
    if (!isDocObject(item)) continue;
    for (const operation of Object.values(item))
      if (
        isDocObject(operation) &&
        typeof operation["x-bun-route-key"] === "string"
      )
        keys.add(operation["x-bun-route-key"]);
  }
  return keys;
}

/** Reads the documents from a module's export (see the module's doc). */
async function readExport(
  value: unknown,
  modulePath: string,
  name: string,
): Promise<LoadedDocuments> {
  if (typeof value === "function" && !isRouter(value)) {
    return readExport(
      await Reflect.apply(value, undefined, []),
      modulePath,
      `${name}()`,
    );
  }
  if (isOpenApi(value)) return { openapi: value, warnings: [] };
  if (
    isPlainObject(value) &&
    "document" in value &&
    isOpenApi(value.document)
  ) {
    return {
      openapi: value.document,
      warnings:
        "warnings" in value && Array.isArray(value.warnings)
          ? value.warnings.map(readProducerWarning)
          : [],
    };
  }
  if (isPlainObject(value) && "openapi" in value && isOpenApi(value.openapi)) {
    return {
      openapi: value.openapi,
      ...("asyncapi" in value && isPlainObject(value.asyncapi)
        ? { asyncapi: value.asyncapi }
        : {}),
      warnings: [],
    };
  }
  const router = isRouter(value)
    ? value
    : isPlainObject(value) && "router" in value && isRouter(value.router)
      ? value.router
      : undefined;
  if (router === undefined) {
    throw new Error(
      `--module ${modulePath}: export "${name}" is not a router, an OpenAPI document, a generateOpenApi() result, { openapi, asyncapi }, an object with a router, or a function returning one`,
    );
  }
  const docs = await importDocs(modulePath);
  const result = docs.generateOpenApi(router, { ...MODULE_DOCUMENT_INFO });
  const warnings = result.warnings.map(readProducerWarning);
  // What the zod schemas hold that the document cannot (plan §5.3): only
  // the router's own schemas show it, so only a module source reports it.
  const listRoutes = await importListRoutes(modulePath);
  if (listRoutes !== undefined)
    warnings.push(
      ...routeDropWarnings(listRoutes(router), documentedKeys(result.document)),
    );
  let asyncapi: object | undefined;
  if (typeof docs.generateAsyncApi === "function") {
    try {
      asyncapi = docs.generateAsyncApi(router, {
        ...MODULE_DOCUMENT_INFO,
      }).document;
    } catch (error) {
      warnings.push({
        at: "document",
        message: `the AsyncAPI document could not be built, so the hash covers the OpenAPI one alone: ${readCause(error).message}`,
      });
    }
  }
  return {
    openapi: result.document,
    ...(asyncapi === undefined ? {} : { asyncapi }),
    warnings,
  };
}

/** One of `generateOpenApi`'s warnings, as the generator's. */
function readProducerWarning(raw: unknown): CodegenWarning {
  const read = readDocValue(raw);
  const warning = isDocObject(read) ? read : {};
  const stage = typeof warning.stage === "string" ? warning.stage : "openapi";
  return {
    at:
      typeof warning.route === "string" ? warning.route : `document (${stage})`,
    message:
      typeof warning.message === "string"
        ? warning.message
        : JSON.stringify(raw),
  };
}

/**
 * Reads the documents from a successful response: one OpenAPI document (JSON,
 * or YAML by its content type), or the dev endpoint's `{ hash, openapi,
 * asyncapi }`. `bun-client watch` reads the dev endpoint's answers with it.
 *
 * @param response The response, already known to be `ok`.
 * @param where What the messages name (`--url <url>`).
 * @throws Error when the body is not one of those.
 */
export async function documentsFromResponse(
  response: Response,
  where: string,
): Promise<LoadedDocuments> {
  const type = response.headers.get("content-type") ?? "";
  const value = parseDocument(await response.text(), /yaml/i.test(type), where);
  if (isOpenApi(value)) return { openapi: value, warnings: [] };
  if (isDocObject(value) && isOpenApi(value.openapi)) {
    return {
      openapi: value.openapi,
      ...(isDocObject(value.asyncapi) ? { asyncapi: value.asyncapi } : {}),
      warnings: [],
    };
  }
  throw new Error(
    `${where}: the answer is neither an OpenAPI document nor { openapi, asyncapi }`,
  );
}

/**
 * Reads the documents a source names.
 *
 * @param source A URL, files, or a module (see {@link DocumentSource}).
 * @param cwd The directory relative paths resolve from. Default: `process.cwd()`.
 * @throws Error when the source cannot be read, or holds no OpenAPI document.
 */
export async function loadDocuments(
  source: DocumentSource,
  cwd: string = process.cwd(),
): Promise<LoadedDocuments> {
  if ("url" in source) {
    let response: Response;
    try {
      response = await fetch(source.url, {
        headers: {
          accept: "application/json, application/yaml;q=0.9",
          ...source.headers,
        },
      });
    } catch (error) {
      throw new Error(`--url ${source.url}: ${readCause(error).message}`, {
        cause: error,
      });
    }
    if (!response.ok) {
      throw new Error(
        `--url ${source.url}: answered ${response.status} ${response.statusText}`.trimEnd(),
      );
    }
    return documentsFromResponse(response, `--url ${source.url}`);
  }
  if ("openapi" in source) {
    const openapi = await readDocumentFile(resolve(cwd, source.openapi));
    if (!isOpenApi(openapi))
      throw new Error(`--openapi ${source.openapi}: not an OpenAPI document`);
    return {
      openapi,
      ...(source.asyncapi === undefined
        ? {}
        : { asyncapi: await readDocumentFile(resolve(cwd, source.asyncapi)) }),
      warnings: [],
    };
  }
  const modulePath = resolve(cwd, source.module);
  const name = source.export ?? "default";
  const loaded = readModule(await import(pathToFileURL(modulePath).href));
  if (!Object.hasOwn(loaded, name)) {
    const names = Object.keys(loaded).sort();
    throw new Error(
      `--module ${source.module}: no export "${name}"${names.length > 0 ? ` (it exports ${names.map((each) => `"${each}"`).join(", ")}; pick one with --export)` : ""}`,
    );
  }
  return readExport(
    Object.getOwnPropertyDescriptor(loaded, name)?.value,
    modulePath,
    name,
  );
}

/**
 * Reads an AsyncAPI document alone, from a file (see {@link AsyncApiFileSource}).
 *
 * @param source The file.
 * @param cwd The directory a relative path resolves from. Default: `process.cwd()`.
 * @throws Error when the file cannot be read or is not an AsyncAPI document.
 */
export async function loadAsyncApiFile(
  source: AsyncApiFileSource,
  cwd: string = process.cwd(),
): Promise<{
  /** The AsyncAPI document. */
  readonly asyncapi: object;
  /** Always empty: a file reports nothing. */
  readonly warnings: readonly CodegenWarning[];
}> {
  const asyncapi = await readDocumentFile(resolve(cwd, source.asyncapiFile));
  if (typeof asyncapi.asyncapi !== "string")
    throw new Error(
      `--asyncapi ${source.asyncapiFile}: not an AsyncAPI document (no "asyncapi" version field)`,
    );
  return { asyncapi, warnings: [] };
}
