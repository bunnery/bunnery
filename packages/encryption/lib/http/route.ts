/** `encryptedRoute()`: the middleware that opens requests and encrypts replies. */
import type {
  BunRequest,
  Logger,
  LoggerLike,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { RequestHead } from "../format";
import type { JsonObject } from "../json";
import type { Decryptor } from "../server/decryptor";
import type { RefusalCode } from "./refusal";
import type { ReplayStore } from "./replay";
import { createLogger, resolveLogger } from "@bunnery/common";
import { fromBase64Url } from "../bytes";
import { DecryptionError } from "../errors";
import {
  checkMaxBytes,
  maxMessageBytes,
  MEDIA_TYPE,
  MESSAGE_HEADER,
  readContent,
} from "../format";
import { internalsOf } from "../server/decryptor";
import { ENCRYPTION_EXTENSION, encryptionExtension } from "./document";
import { refuse } from "./refusal";
import { sealingTransform } from "./reply";

/** How old a request may be, by default, when replays are checked: 5 minutes. */
const WINDOW_MS = 300_000;
/**
 * The request headers that would let someone on the way, who can change them,
 * steer the reply to an opened request. They are removed from it.
 *
 * - Conditions and ranges: with a guessed `ETag` or date, the status says
 *   whether the guess about the plain reply was right.
 * - A method in a header, for a framework that puts it in the place of the one
 *   that was sealed.
 * - An upgrade: a WebSocket's frames would not be encrypted.
 * - `Accept-Encoding`: a compressed reply could not be encrypted after it.
 */
const STEERING_HEADERS = [
  "If-None-Match",
  "If-Modified-Since",
  "If-Match",
  "If-Unmodified-Since",
  "If-Range",
  "Range",
  "X-HTTP-Method-Override",
  "X-HTTP-Method",
  "X-Method-Override",
  "Upgrade",
  "Accept-Encoding",
] as const;
/**
 * How `encryptedRoute()` documents the routes it covers: @bunnery/common's
 * OpenAPI generator writes what a middleware has under this symbol on their
 * operations, and `bun-client generate` reads it from there. Written by value,
 * since this module imports only types of @bunnery/common.
 */
const DOCUMENTED = {
  [Symbol.for("@bunnery/common.operationExtensions")]: {
    [ENCRYPTION_EXTENSION]: encryptionExtension(),
  },
};
/**
 * What is logged when `required: false` is used while `NODE_ENV` is
 * `production`: plain requests are then accepted, and answered in plain text.
 */
const PLAIN_IN_PRODUCTION =
  "encryptedRoute(): required is false while NODE_ENV is production, so requests that are not encrypted are accepted and answered in plain text. Set required: true once every client encrypts";

/** The name of what `encryptedRoute()` logs, given or not. */
const LOGGER_NAME = "bun-encryption";

/** The decryptors whose `required: false` was warned about: once each. */
const WARNED = new WeakSet<Decryptor>();

/** A message's id, as the client makes it and no longer than a key may be. */
const MESSAGE_ID = /^[\w-]{16,64}$/;

/** What a header can hold: no line break, and no character beyond Latin-1. */
const HEADER_VALUE = /^[\t\x20-\x7E\x80-\xFF]*$/;

/** Options for {@link encryptedRoute}. */
export interface EncryptedRouteOptions {
  /**
   * Whether a request that is not encrypted is refused, with a `415`. With
   * `false` it goes through as it came, and is answered in plain text, for a
   * while during which older clients still send those, or in development,
   * where the page may send plain requests to be read in the network tab.
   * With `false` while `NODE_ENV` is `production`, a warning is logged once
   * for each decryptor, to {@link logger}, when the middleware is made.
   * Default: `true`.
   */
  required?: boolean;
  /**
   * The path the client called, when it is not `req.path`: behind a proxy
   * that changes it. The query must be the one that arrived, unless the answer
   * has a `?`: what follows it is then the query the client called with, for a
   * proxy that changes that too. Default: `(req) => req.path`.
   */
  path?: (req: BunRequest) => string;
  /**
   * The most bytes a request's body may have, as it was before it was
   * encrypted: for an upload, the whole form. A larger one is refused with a
   * `413`, before it is read when the app has `deferBody` and the request says
   * its length, and otherwise before it is opened, or right after when it is
   * only a little too large. The app's own limits hold as well: the smallest
   * wins. Default: 10,485,760, which is 10 MiB.
   */
  maxBytes?: number;
  /**
   * Refuse a request that was received before, and one that is too old to
   * tell. Default: off, and a copy of a request is handled again. Where a
   * request passes two `encryptedRoute()`s, it belongs on the first: what runs
   * between them would answer a copy.
   */
  replay?: {
    /** Where the ids seen are kept: `memoryReplayStore()` or `replayStore(cache)`. */
    store: ReplayStore;
    /**
     * How long after it was encrypted a request is accepted, and how far the
     * client's clock may be wrong, in milliseconds. Default: 300,000, which
     * is 5 minutes.
     */
    windowMs?: number;
  };
  /**
   * Where what the middleware logs goes: the warning about `required: false`
   * in production. Any logger @bunnery/common's `resolveLogger` accepts: a
   * `Logger`, a function that takes each record, a console-like object, or a
   * pino, bunyan, winston, consola, log4js, tslog or NestJS logger. Its records
   * are named `bun-encryption`. It is never given a key, nor anything of a
   * request. Default: a console logger named `bun-encryption`.
   */
  logger?: LoggerLike;
}

/** A request this module has opened, for a second `encryptedRoute()` on its way. */
interface Opened {
  /** What opened it. */
  readonly decryptor: Decryptor;
  /** Its sealed head. */
  readonly head: RequestHead;
  /** How many bytes its body has. */
  readonly size: number;
  /** The stores its id was claimed in. */
  readonly claimed: Set<ReplayStore>;
}

/** The requests opened so far. */
const OPENED = new WeakMap<BunRequest, Opened>();

/** Whether `NODE_ENV` says production: read when a middleware is made, as a server starts. */
function isProduction(): boolean {
  return globalThis.process?.env.NODE_ENV === "production";
}

/**
 * The logger `logger` names, under this package's name, or `undefined` when
 * none is given: the console logger is made only when there is something to
 * log.
 */
function loggerOf(logger: LoggerLike | undefined): Logger | undefined {
  if (logger === undefined) return undefined;
  // `null` is refused too: only a missing logger means the default.
  if (logger === null) throw loggerRefusal(undefined);
  let resolved: Logger;
  try {
    resolved = resolveLogger(logger);
  } catch (error) {
    throw loggerRefusal(error);
  }
  return resolved.child({}, { name: LOGGER_NAME });
}

/** The refusal of a `logger` option, with why it could not be used. */
function loggerRefusal<C>(cause: C): TypeError {
  return new TypeError(
    "logger must be a Logger, a function that takes each record, a console-like object, or a pino, bunyan, winston, consola, log4js, tslog or NestJS logger",
    { cause },
  );
}

/** The head of a request's content, or `undefined` for another kind of content. */
function requestHead(head: Readonly<JsonObject>): RequestHead | undefined {
  const { m, p, q, t, at, id } = head;
  // A single value's head has a purpose: it was meant for a field, not a route.
  return typeof m === "string" &&
    typeof p === "string" &&
    (q === undefined || typeof q === "string") &&
    (t === undefined || (typeof t === "string" && HEADER_VALUE.test(t))) &&
    (at === undefined || typeof at === "number") &&
    (id === undefined || typeof id === "string") &&
    !("purpose" in head)
    ? { m, p, q, t, at, id }
    : undefined;
}

/**
 * The body of a request that does not say its length, read here because the
 * app may have no limit: `undefined` once it is over `limit`.
 */
async function readUpTo(
  { body }: Request,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  // Bun's declarations type a request's body as a stream of `any`: bytes.
  const stream: AsyncIterable<Uint8Array> | Iterable<Uint8Array> = body ?? [];
  // Leaving the loop cancels the rest.
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) return undefined;
    chunks.push(chunk);
  }
  // Not `concat()`: many small chunks are too many arguments for one call.
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * The bytes of the encrypted message `req` carries: in its body, of at most
 * `limit` bytes, or in a header when it has none.
 */
async function messageOf(
  req: BunRequest,
  limit: number,
): Promise<
  Uint8Array<ArrayBuffer> | "ENCRYPTION_REQUIRED" | "MALFORMED" | "TOO_LARGE"
> {
  const type = req.getHeader("Content-Type")?.split(";")[0];
  const header = req.getHeader(MESSAGE_HEADER);
  const inBody = type?.trim().toLowerCase() === MEDIA_TYPE;
  if (!inBody && header === null) return "ENCRYPTION_REQUIRED";
  let body: Uint8Array | undefined = req.buffer;
  // Not read yet, with `deferBody`.
  if (body === undefined && (inBody || req.hasBody)) {
    const declared = req.getHeader("Content-Length");
    if (declared !== null && Number(declared) > limit) return "TOO_LARGE";
    if (declared === null && !req.request.bodyUsed) {
      body = await readUpTo(req.request, limit);
      if (body === undefined) return "TOO_LARGE";
    } else {
      // Under the app's own limit as well. No more arrives than was declared.
      await req.parseBody();
      body = req.buffer;
    }
  }
  if (body !== undefined && body.length > limit) return "TOO_LARGE";
  const hasBody = body !== undefined && body.length > 0;
  if (inBody) {
    // Two messages: which one is meant is anyone's guess.
    if (header !== null || body === undefined || body.length === 0)
      return "MALFORMED";
    // A view, not a copy: an upload is in memory often enough. Bytes in
    // shared memory, which no body is read into, would be copied.
    const { buffer } = body;
    return buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer, body.byteOffset, body.byteLength)
      : new Uint8Array(body);
  }
  // The header speaks for a request without a body: this one was added.
  if (hasBody) return "ENCRYPTION_REQUIRED";
  return fromBase64Url(header!) ?? "MALFORMED";
}

/**
 * Middleware that opens encrypted requests and encrypts every reply to them.
 * Put it before `validate()` and the handler, which then see an ordinary
 * request: JSON, a form, an upload.
 *
 * ```ts
 * app.post("/payments", encryptedRoute(decryptor), validate({ body: Payment }), pay);
 * app.use("/api", encryptedRoute(decryptor)); // or for every route under a path
 * ```
 *
 * The client is `encryptedFetch()`. Once a request is accepted, everything a
 * route or an error handler answers it with is encrypted. Only the empty `404`
 * of a path without a route is not. The method, the path and the query are
 * checked against the ones that were encrypted, and so is whether there was a
 * body. The host is not: give each tenant a decryptor with an `audience` of
 * its own.
 *
 * A request that is refused here gets a JSON body with a `code`, see
 * {@link RefusalCode}, which is never encrypted and says nothing of the
 * request. Anyone who sees a request can send a copy, and the reply to the
 * copy opens as the reply to the request does. So an encrypted error says that
 * the server answered a copy of the request this way, never that the request
 * did not run. Only an encrypted success says that it ran.
 *
 * The headers are the ones that arrived, which anyone on the way may have
 * changed, cookies included. Headers that would let them learn about
 * the reply are removed from an opened request: `If-None-Match` and the other
 * conditions, `Range`, `Upgrade`, and a method override.
 *
 * What runs before this middleware, such as a rate limit, answers in plain
 * text. Opening a request costs the server work, and takes room in the replay
 * store, so a rate limit belongs there.
 *
 * In an OpenAPI document from `generateOpenApi()`, the routes it covers have
 * `x-bunnery-encryption`, which `bun-client generate` writes in the client's
 * manifest as `encrypted: true`. For a document made elsewhere, such as
 * better-auth's, `markEncrypted()` adds it.
 *
 * @param decryptor What `createDecryptor()` returned.
 * @param options   What to accept.
 * @throws {TypeError} for a decryptor made by something else, or an option of
 *   the wrong type.
 */
export function encryptedRoute(
  decryptor: Decryptor,
  options: EncryptedRouteOptions = {},
): RouterMiddlewareHandler {
  const { open } = internalsOf(decryptor, "encryptedRoute");
  const { required = true, path = (req) => req.path, replay } = options;
  const maxBytes = checkMaxBytes(options.maxBytes);
  // An environment variable's "false" must not quietly mean true, nor "" false.
  if (typeof required !== "boolean")
    throw new TypeError("required must be true or false");
  if (typeof path !== "function")
    throw new TypeError("path must be a function that answers the path");
  const logger = loggerOf(options.logger);
  const windowMs = replay?.windowMs ?? WINDOW_MS;
  if (replay !== undefined) {
    // From JavaScript, anything.
    const store: Partial<ReplayStore> | undefined = replay.store;
    if (typeof store?.claim !== "function")
      throw new TypeError(
        "replay.store must be memoryReplayStore() or replayStore(cache)",
      );
    if (!Number.isFinite(windowMs) || windowMs <= 0)
      throw new TypeError(
        "replay.windowMs must be a number of milliseconds above 0",
      );
  }
  // Once the options are known to be good: a refused one makes no middleware.
  if (!required && !WARNED.has(decryptor) && isProduction()) {
    WARNED.add(decryptor);
    (logger ?? createLogger({ name: LOGGER_NAME })).warn(PLAIN_IN_PRODUCTION);
  }

  /** Whether `head` was sealed for what `req` asks for. The query is compared as text, before it is parsed. */
  const isFor = (head: RequestHead, req: BunRequest): boolean => {
    const called = path(req);
    const queryAt = called.indexOf("?");
    const [pathname, query] =
      queryAt === -1
        ? [called, req.search.slice(1)]
        : [called.slice(0, queryAt), called.slice(queryAt + 1)];
    return (
      head.m === req.method &&
      head.p === pathname &&
      // None and an empty one are alike: a bare "?" is easily lost on the way.
      (head.q ?? "") === query &&
      // No client sends a fragment, and `req.url` would show an added one.
      req.hash === ""
    );
  };

  /** What is wrong with an opened request, or nothing. */
  const problemWith = async (
    req: BunRequest,
    { head, size, claimed }: Opened,
  ): Promise<RefusalCode | undefined> => {
    if (size > maxBytes) return "TOO_LARGE";
    if (!isFor(head, req)) return "WRONG_ROUTE";
    if (replay === undefined || claimed.has(replay.store)) return undefined;
    const { at, id } = head;
    if (at === undefined || id === undefined || !MESSAGE_ID.test(id))
      return "MALFORMED";
    const age = Date.now() - at;
    // Written so that a time that is not a number is refused too.
    if (!(Math.abs(age) <= windowMs)) return "EXPIRED";
    // Kept for as long as any server would accept it, the clocks of two
    // servers being up to one window apart.
    if (!(await replay.store.claim(id, 2 * windowMs - age))) return "REPLAYED";
    claimed.add(replay.store);
    return undefined;
  };

  const middleware: RouterMiddlewareHandler = async (req, res, next) => {
    const before = OPENED.get(req);
    if (before?.decryptor === decryptor) {
      // Opened by the same decryptor further up: only this one's checks are left.
      const problem = await problemWith(req, before);
      if (problem === undefined) next();
      else refuse(res, problem);
      return;
    }

    const message = await messageOf(req, maxMessageBytes(maxBytes));
    // Half encrypted, a message beside a plain body, is not plain: it is refused below.
    if (
      message === "ENCRYPTION_REQUIRED" &&
      !required &&
      req.getHeader(MESSAGE_HEADER) === null
    ) {
      // A cache must not answer an encrypted request with this one's plain reply.
      res.vary(MESSAGE_HEADER);
      return next();
    }
    if (typeof message === "string") return refuse(res, message);

    let opened: Awaited<ReturnType<typeof open>>;
    try {
      opened = await open(message);
    } catch (error) {
      // A key source that is down is the server's failure, not the sender's.
      if (!(error instanceof DecryptionError)) throw error;
      if ("cause" in error) throw error.cause;
      // Never for a request, whose message names no purpose.
      if (error.code === "WRONG_PURPOSE") throw error;
      return refuse(res, error.code);
    }
    const { content, ...exchange } = opened;
    const inBody = req.getHeader(MESSAGE_HEADER) === null;

    let request: RequestHead | undefined;
    let body: Uint8Array<ArrayBuffer>;
    try {
      const read = readContent(content);
      request = requestHead(read.head);
      ({ body } = read);
    } catch {
      return refuse(res, "MALFORMED");
    }
    // A client uses the header for a request without a body, and for no other.
    // So a body that was moved there, where it would be missed, is refused.
    if (
      request === undefined ||
      inBody !== (request.t !== undefined || body.length > 0)
    )
      return refuse(res, "MALFORMED");

    const state: Opened = {
      decryptor,
      head: request,
      size: body.length,
      claimed: new Set(),
    };
    const problem = await problemWith(req, state);
    if (problem !== undefined) return refuse(res, problem);

    // The request is accepted. From here on nothing is answered in plain text.
    res.addResponseTransform(sealingTransform(exchange), {
      first: true,
      errors: true,
    });
    for (const name of STEERING_HEADERS) req.removeHeader(name);
    req.removeHeader(MESSAGE_HEADER);
    // Without a body there is no type either, whatever was added on the way.
    req.removeHeader("Content-Type");
    if (inBody || req.hasBody) await req.replaceBody(body, request.t);
    OPENED.set(req, state);
    next();
  };
  return Object.assign(middleware, DOCUMENTED);
}
