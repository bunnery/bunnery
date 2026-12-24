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
  return (mimeInstance ??= (require("mime") as { default: typeof mimeModule })
    .default);
}

/** The `busboy` package's function. */
export function loadBusboy(): typeof busboyModule {
  return (busboyFunction ??= require("busboy") as typeof busboyModule);
}

/** The `tldts` package's exports: the public suffix list (`req.subdomains`). */
export function loadTldts(): typeof tldtsModule {
  return (tldtsExports ??= require("tldts") as typeof tldtsModule);
}

/** The `file-type` package's exports. */
export function loadFileType(): typeof fileTypeModule {
  return (fileTypeExports ??= require("file-type") as typeof fileTypeModule);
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
  const bound = new Map<PropertyKey, unknown>();
  let loaded: T | undefined;
  const target = (): T => (loaded ??= load());
  return new Proxy({} as T, {
    get(_target, key) {
      const instance = target();
      const value: unknown = Reflect.get(instance, key, instance);
      if (typeof value !== "function") {
        return value;
      }
      let method = bound.get(key);
      if (method === undefined) {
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
  return (nodeEvents ??= require("node:events") as typeof import("node:events"))
    .EventEmitter;
}

/** `node:stream`, once loaded. */
let nodeStream: typeof import("node:stream") | undefined;
/** `node:stream`. */
export function loadStream(): typeof import("node:stream") {
  return (nodeStream ??=
    require("node:stream") as typeof import("node:stream"));
}

/** `node:zlib`, once loaded. */
let nodeZlib: typeof import("node:zlib") | undefined;
/** `node:zlib`. */
export function loadZlib(): typeof import("node:zlib") {
  return (nodeZlib ??= require("node:zlib") as typeof import("node:zlib"));
}

/** `node:crypto`, once loaded. */
let nodeCrypto: typeof import("node:crypto") | undefined;
/** `node:crypto`. */
export function loadCrypto(): typeof import("node:crypto") {
  return (nodeCrypto ??=
    require("node:crypto") as typeof import("node:crypto"));
}

/** `node:util`, once loaded. */
let nodeUtil: typeof import("node:util") | undefined;
/** `node:util`. */
export function loadUtil(): typeof import("node:util") {
  return (nodeUtil ??= require("node:util") as typeof import("node:util"));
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
  return (nodeFsPromises ??=
    require("node:fs/promises") as typeof import("node:fs/promises"));
}

/** `node:os`, once loaded. */
let nodeOs: typeof import("node:os") | undefined;
/** `node:os`: only an upload to disk with no destination asks it (`tmpdir()`). */
export function loadOs(): typeof import("node:os") {
  return (nodeOs ??= require("node:os") as typeof import("node:os"));
}

/** `node:net`, once loaded. */
let nodeNet: typeof import("node:net") | undefined;
/** `node:net`. */
export function loadNet(): typeof import("node:net") {
  return (nodeNet ??= require("node:net") as typeof import("node:net"));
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
  return (serveStatic ??=
    require("../serveStatic") as typeof serveStaticModule);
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
    const { SseWriter } = require("../sse/writer") as typeof sseWriterModule;
    const { sseHeaders } =
      require("../sse/response") as typeof sseResponseModule;
    sse = { SseWriter, sseHeaders };
  }
  return sse;
}
