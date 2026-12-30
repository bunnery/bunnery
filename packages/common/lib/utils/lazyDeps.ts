/**
 * The dependencies a request rarely needs, loaded on first use rather than at
 * import. Each one costs memory the moment it is used whether or not a
 * request ever needs it again: measured on Bun 1.5.0, loaded and called once,
 * after a full GC, `mime` about 13 MB of resident memory and 7,000 heap
 * objects, `file-type` about 20 MB and 11,000, `tldts` about 16 MB and 360,
 * `busboy` about 6 MB. Most servers
 * answer requests that never sniff an upload, read a subdomain or name a
 * type outside the built-in mime table (`./mimeTable`). Content negotiation
 * and type matching are built in (`./accepts`, `./typeIs`) and load nothing.
 *
 * `require`, not `import()`: the callers are synchronous, and
 * `bun build --compile` bundles a `require` of a constant name (it leaves
 * `import.meta.require` to run time). Each loader keeps what it loaded, so
 * the first call pays the load and every later one a field read.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- loading on first use is this module's purpose (see above) */
import type busboyModule from "busboy";
import type * as fileTypeModule from "file-type";
import type mimeModule from "mime";
import type * as tldtsModule from "tldts";
import type * as serveStaticModule from "../serveStatic";
import type * as sseResponseModule from "../sse/response";
import type * as sseWriterModule from "../sse/writer";
import process from "node:process";

/** `mime`'s default instance, once loaded. */
let mimeInstance: typeof mimeModule | undefined;
/** `busboy`, once loaded. */
let busboyFunction: typeof busboyModule | undefined;
/** `tldts`, once loaded. */
let tldtsExports: typeof tldtsModule | undefined;
/** `file-type`, once loaded. */
let fileTypeExports: typeof fileTypeModule | undefined;

/** `mime`'s default instance (`getType`, `getExtension`, …). */
export function loadMime(): typeof mimeModule {
  return (mimeInstance ??= readMimeModule(require("mime")));
}

/** The `busboy` package's function. */
export function loadBusboy(): typeof busboyModule {
  return (busboyFunction ??= readBusboyModule(require("busboy")));
}

/** The `tldts` package's exports: the public suffix list (`req.subdomains`). */
export function loadTldts(): typeof tldtsModule {
  return (tldtsExports ??= readTldtsModule(require("tldts")));
}

/** The `file-type` package's exports. */
export function loadFileType(): typeof fileTypeModule {
  return (fileTypeExports ??= readFileTypeModule(require("file-type")));
}

/*
 * The readers below take what `require` returned, which the type checker
 * cannot see, and check each member this package (or, for `mime`, the
 * `mime` export) uses: that it is there and is a function. They cannot check
 * a function's signature; that rests on the module being the package named,
 * at the version `package.json` declares. A module without a member throws
 * here, naming it, rather than failing later at the call.
 */

/** Throws the error a reader below throws for a module without `member`. */
function missingMember(module: string, member: string): never {
  throw new TypeError(
    `${module} did not load as expected: it has no function "${member}"`,
  );
}

/** Whether `value` has a function `member`. */
function hasFunction(value: object, member: string): boolean {
  return typeof Reflect.get(value, member) === "function";
}

/** The members of `mime`'s instance that `getMimeType`, `getMimeExtension` and the `mime` export use. */
const MIME_MEMBERS = [
  "getType",
  "getExtension",
  "getAllExtensions",
  "define",
] as const;

/** Whether `value` is `mime`'s module: a `default` instance with {@link MIME_MEMBERS}. */
function isMimeModule(value: unknown): value is { default: typeof mimeModule } {
  if (typeof value !== "object" || value === null || !("default" in value)) {
    return false;
  }
  const instance = value.default;
  return (
    typeof instance === "object" &&
    instance !== null &&
    MIME_MEMBERS.every((member) => hasFunction(instance, member))
  );
}

/** `mime`'s default instance, from its module; see the readers' note above. */
function readMimeModule(value: unknown): typeof mimeModule {
  if (!isMimeModule(value)) {
    return missingMember("mime", MIME_MEMBERS.join(", "));
  }
  return value.default;
}

/** Whether `value` is `busboy`'s module: the function itself. */
function isBusboyModule(value: unknown): value is typeof busboyModule {
  return typeof value === "function";
}

/** `busboy`'s function, from its module; see the readers' note above. */
function readBusboyModule(value: unknown): typeof busboyModule {
  return isBusboyModule(value) ? value : missingMember("busboy", "busboy");
}

/** Whether `value` is `tldts`' module, with the `parse` `req.subdomains` calls. */
function isTldtsModule(value: unknown): value is typeof tldtsModule {
  return (
    typeof value === "object" && value !== null && hasFunction(value, "parse")
  );
}

/** `tldts`' exports, from its module; see the readers' note above. */
function readTldtsModule(value: unknown): typeof tldtsModule {
  return isTldtsModule(value) ? value : missingMember("tldts", "parse");
}

/** Whether `value` is `file-type`'s module, with the `fileTypeFromBuffer` sniffing calls. */
function isFileTypeModule(value: unknown): value is typeof fileTypeModule {
  return (
    typeof value === "object" &&
    value !== null &&
    hasFunction(value, "fileTypeFromBuffer")
  );
}

/** `file-type`'s exports, from its module; see the readers' note above. */
function readFileTypeModule(value: unknown): typeof fileTypeModule {
  return isFileTypeModule(value)
    ? value
    : missingMember("file-type", "fileTypeFromBuffer");
}

/**
 * Whether a request has a body, as `type-is`'s `hasBody` decides it: a
 * `Transfer-Encoding` header, or a `Content-Length` that is a number. The
 * same expression.
 */
export function hasBody(request: {
  headers: Record<string, string | string[] | undefined>;
}): boolean {
  return (
    request.headers["transfer-encoding"] !== undefined ||
    !Number.isNaN(Number(request.headers["content-length"]))
  );
}

/**
 * An object standing for the one `load` returns, loaded on first use (and
 * `load` called once): each
 * property read, `in` test, key listing and prototype lookup is the loaded
 * object's, and a method is bound to it (once per name), so a class
 * instance's private fields keep working through it and `instanceof` its
 * class holds.
 */
export function lazyInstance<T extends object>(load: () => T): T {
  // eslint-disable-next-line no-restricted-syntax -- lazyInstance's stand-in Proxy: a value not loaded yet, whose reads, methods and placeholder pass through to the loaded object
  const bound = new Map<PropertyKey, unknown>();
  let loaded: T | undefined;
  const target = (): T => (loaded ??= load());
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- lazyInstance's stand-in Proxy: a value not loaded yet, whose reads, methods and placeholder pass through to the loaded object
  return new Proxy({} as T, {
    get(_target, key) {
      const instance = target();
      // eslint-disable-next-line no-restricted-syntax -- lazyInstance's stand-in Proxy: a value not loaded yet, whose reads, methods and placeholder pass through to the loaded object
      const value: unknown = Reflect.get(instance, key, instance);
      if (typeof value !== "function") {
        return value;
      }
      let method = bound.get(key);
      if (method === undefined) {
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions, no-restricted-syntax -- lazyInstance's stand-in Proxy: a value not loaded yet, whose reads, methods and placeholder pass through to the loaded object
        method = (value as (...args: unknown[]) => unknown).bind(instance);
        bound.set(key, method);
      }
      return method;
    },
    set: (_target, key, value) => Reflect.set(target(), key, value),
    has: (_target, key) => Reflect.has(target(), key),
    ownKeys: () => Reflect.ownKeys(target()),
    getOwnPropertyDescriptor(_target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target(), key);
      // A proxy may report a property only as configurable as its target's.
      return descriptor === undefined
        ? undefined
        : { ...descriptor, configurable: true };
    },
    defineProperty: (_target, key, descriptor) =>
      Reflect.defineProperty(target(), key, descriptor),
    deleteProperty: (_target, key) => Reflect.deleteProperty(target(), key),
    getPrototypeOf: () => Reflect.getPrototypeOf(target()),
  });
}

/*
 * Node built-ins, the same way: in Bun each is a module of JavaScript loaded
 * on first import (`node:stream`, `node:zlib`, `node:crypto` and `node:net`
 * about 2.5–3.5 MB of resident memory each, measured on 1.5.0), and a
 * request rarely needs one.
 */

/** `node:events`, once loaded. */
let nodeEvents: typeof import("node:events") | undefined;
/**
 * `node:events`' `EventEmitter`: the request, response, socket and adapter
 * events are made on the first listener, and loading the module costs about
 * 1.5 MB of resident memory (measured on 1.5.0, compiled).
 */
export function loadEventEmitter(): typeof import("node:events").EventEmitter {
  return (nodeEvents ??= process.getBuiltinModule("node:events")).EventEmitter;
}

/** `node:stream`, once loaded. */
let nodeStream: typeof import("node:stream") | undefined;
/** `node:stream`. */
export function loadStream(): typeof import("node:stream") {
  return (nodeStream ??= process.getBuiltinModule("node:stream"));
}

/** `node:zlib`, once loaded. */
let nodeZlib: typeof import("node:zlib") | undefined;
/** `node:zlib`. */
export function loadZlib(): typeof import("node:zlib") {
  return (nodeZlib ??= process.getBuiltinModule("node:zlib"));
}

/** `node:crypto`, once loaded. */
let nodeCrypto: typeof import("node:crypto") | undefined;
/** `node:crypto`. */
export function loadCrypto(): typeof import("node:crypto") {
  return (nodeCrypto ??= process.getBuiltinModule("node:crypto"));
}

/** `node:util`, once loaded. */
let nodeUtil: typeof import("node:util") | undefined;
/** `node:util`. */
export function loadUtil(): typeof import("node:util") {
  return (nodeUtil ??= process.getBuiltinModule("node:util"));
}

/** `node:fs/promises`, once loaded. */
let nodeFsPromises: typeof import("node:fs/promises") | undefined;
/**
 * `node:fs/promises`: only sending a file (`res.sendFile`, `res.download`,
 * static files) and `pathExists` read the file system, and loading it costs
 * about 0.8 MB of resident memory beside `node:fs` (measured on 1.5.0,
 * compiled).
 */
export function loadFsPromises(): typeof import("node:fs/promises") {
  return (nodeFsPromises ??= process.getBuiltinModule("node:fs/promises"));
}

/** `node:os`, once loaded. */
let nodeOs: typeof import("node:os") | undefined;
/** `node:os`: only an upload to disk with no destination asks it (`tmpdir()`). */
export function loadOs(): typeof import("node:os") {
  return (nodeOs ??= process.getBuiltinModule("node:os"));
}

/** `node:net`, once loaded. */
let nodeNet: typeof import("node:net") | undefined;
/** `node:net`. */
export function loadNet(): typeof import("node:net") {
  return (nodeNet ??= process.getBuiltinModule("node:net"));
}

/*
 * This package's own optional areas, the same way: modules only some
 * applications use, loaded the first time one is used rather than by every
 * server that imports the adapter.
 */

/** `./serveStatic`, once loaded. */
let serveStatic: typeof serveStaticModule | undefined;
/** `./serveStatic`: static files (`useStaticAssets`, the adapters' `static()`). */
export function loadServeStatic(): typeof serveStaticModule {
  return (serveStatic ??= readServeStaticModule(require("../serveStatic")));
}

/** `./sse/writer` and `./sse/response`, once loaded. */
let sse:
  | {
      /** `./sse/writer`'s `SseWriter`. */
      SseWriter: typeof sseWriterModule.SseWriter;
      /** `./sse/response`'s `sseHeaders`. */
      sseHeaders: typeof sseResponseModule.sseHeaders;
    }
  | undefined;
/** What `res.sse()` needs: the writer, and the headers an event stream is sent with. */
export function loadSse(): NonNullable<typeof sse> {
  if (sse === undefined) {
    const { SseWriter } = readSseWriterModule(require("../sse/writer"));
    const { sseHeaders } = readSseResponseModule(require("../sse/response"));
    sse = { SseWriter, sseHeaders };
  }
  return sse;
}

/*
 * This package's own modules, read as the packages above are: each checked
 * for the members used, which this package's own tests hold to their types.
 */

/** Whether `value` is `./serveStatic`, with its `createServeStaticHandler`. */
function isServeStaticModule(
  value: unknown,
): value is typeof serveStaticModule {
  return (
    typeof value === "object" &&
    value !== null &&
    hasFunction(value, "createServeStaticHandler")
  );
}

/** `./serveStatic`, from its module. */
function readServeStaticModule(value: unknown): typeof serveStaticModule {
  return isServeStaticModule(value)
    ? value
    : missingMember("./serveStatic", "createServeStaticHandler");
}

/** Whether `value` is `./sse/writer`, with its `SseWriter` class. */
function isSseWriterModule(value: unknown): value is typeof sseWriterModule {
  return (
    typeof value === "object" &&
    value !== null &&
    hasFunction(value, "SseWriter")
  );
}

/** `./sse/writer`, from its module. */
function readSseWriterModule(value: unknown): typeof sseWriterModule {
  return isSseWriterModule(value)
    ? value
    : missingMember("./sse/writer", "SseWriter");
}

/** Whether `value` is `./sse/response`, with its `sseHeaders`. */
function isSseResponseModule(
  value: unknown,
): value is typeof sseResponseModule {
  return (
    typeof value === "object" &&
    value !== null &&
    hasFunction(value, "sseHeaders")
  );
}

/** `./sse/response`, from its module. */
function readSseResponseModule(value: unknown): typeof sseResponseModule {
  return isSseResponseModule(value)
    ? value
    : missingMember("./sse/response", "sseHeaders");
}
