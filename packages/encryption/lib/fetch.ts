/** `encryptedFetch()`: a `fetch` whose requests and replies are encrypted. */
import type { Encryptor, SealedMessage, SealingEncryptor } from "./encryptor";
import type { RequestHead } from "./format";
import { fromBase64Url, toBase64Url } from "./bytes";
import { DecryptionError, PlaintextReplyError } from "./errors";
import {
  BODILESS,
  checkMaxBytes,
  joinContent,
  MEDIA_TYPE,
  MESSAGE_HEADER,
  MESSAGE_ID_BYTES,
} from "./format";
import { openReply } from "./reply";

/** Options for {@link encryptedFetch}. */
export interface EncryptedFetchOptions {
  /** What sends the encrypted request. Default: the global `fetch`. */
  fetch?: (request: Request) => Promise<Response>;
  /**
   * The most bytes a request's body may have, before it is encrypted: for an
   * upload, the whole form. A larger one is a `RangeError`, and nothing is
   * encrypted or sent. Set the same number as the `maxBytes` of
   * `encryptedRoute()`. Default: 10,485,760, which is 10 MiB.
   */
  maxBytes?: number;
  /**
   * For debugging, in development: called with each exchange's request and
   * reply as the page has them, before the request is encrypted and after
   * the reply is opened. What is sent does not change, nor does the reply the
   * caller gets: the reply given here is a copy, whose body is held for it
   * until it is read or cancelled. Called once for each reply this answers
   * with, and not when it throws. An error the function throws, or a promise
   * it returns rejects with, is logged to the console and the exchange goes
   * on. Default: none.
   *
   * It shows nothing the page does not hold already. The network tab still
   * shows what was sent: the encrypted messages.
   */
  onExchange?: (exchange: EncryptedExchange) => void | Promise<void>;
}

/** One exchange of {@link encryptedFetch}, as `onExchange` is given it. */
export interface EncryptedExchange {
  /** The request, as it was before it was encrypted. */
  readonly request: Request;
  /** A copy of the reply, as the caller gets it: opened when `encrypted` is `true`. */
  readonly reply: EncryptedResponse;
}

/** A `Response` that says whether it was encrypted; see {@link encryptedFetch}. */
export type EncryptedResponse = Response & {
  /**
   * `true` for a reply that was encrypted and has been opened: the server
   * wrote its status and its body, for this request or for a copy of it that
   * someone on the way sent. So a success says that the request ran, and an
   * error does not say that it did not. `false` for an error (a status of 400
   * or more) that came in plain text, as the refusals of `encryptedRoute()`
   * do, and for a redirect that `redirect: "manual"` stopped at: anyone on the
   * way may have written those.
   */
  readonly encrypted: boolean;
};

/** The bytes `body` has at least, as far as that is known before it is read. */
function sizeOf(body: RequestInit["body"] | File | string): number {
  if (body instanceof Blob) return body.size;
  let size = 0;
  if (body instanceof FormData)
    body.forEach((value) => {
      size += sizeOf(value);
    });
  return size;
}

/** `response`, with `fields` defined on it. */
function marked(
  response: Response,
  fields: { encrypted: boolean; url?: string; redirected?: boolean },
): EncryptedResponse {
  mark(
    response,
    Object.fromEntries(
      Object.entries(fields).map(([name, value]) => [name, { value }]),
    ),
  );
  return response;
}

/**
 * Defines `properties` on `response`, which holds `encrypted` once they are
 * `marked()`'s, or the own properties of a reply it marked. A clone is typed
 * by Bun's declarations with another `Response`, hence `object`.
 */
function mark(
  response: object,
  properties: PropertyDescriptorMap,
): asserts response is EncryptedResponse {
  Object.defineProperties(response, properties);
}

/** `to`, a clone of `from`, with the properties `marked()` defined on `from`. */
function copyMarks<T extends object>(
  to: T,
  from: EncryptedResponse,
): T & EncryptedResponse {
  mark(to, Object.getOwnPropertyDescriptors(from));
  return to;
}

/**
 * Whether `encryptor` is one `createEncryptor()` made: it has `"~seal"`,
 * which nothing else has. From JavaScript, it may be anything.
 */
export function isSealing(
  encryptor: Encryptor | undefined,
): encryptor is SealingEncryptor {
  return "~seal" in new Object(encryptor);
}

/** Whether `response` has an encrypted body. */
function hasSealedBody({ headers }: Response): boolean {
  const type = headers.get("content-type")?.split(";")[0];
  return type?.trim().toLowerCase() === MEDIA_TYPE;
}

/** Whether a plain 422 says that the server does not have the key. */
async function isUnknownKey(response: Response): Promise<boolean> {
  try {
    return isUnknownKeyProblem(await response.clone().json());
  } catch {
    return false;
  }
}

/** Whether a problem's body has the `code` `UNKNOWN_KEY`. */
function isUnknownKeyProblem(
  body: unknown,
): body is { readonly code: "UNKNOWN_KEY" } {
  return (
    typeof body === "object" &&
    body !== null &&
    "code" in body &&
    body.code === "UNKNOWN_KEY"
  );
}

/** `work`, or why `signal` aborted when that comes first: a key that never loads must not outlast a timeout. */
function unlessAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the signal's reason as it is, whatever it is: what fetch() itself rejects with
      reject(signal.reason);
    signal.addEventListener("abort", abort);
    if (signal.aborted) abort();
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * A `fetch` that encrypts each request's body with the server's public key,
 * and opens the encrypted reply. The route it calls has `encryptedRoute()`,
 * from `@bunnery/encryption/http`.
 *
 * ```ts
 * const secureFetch = encryptedFetch(createEncryptor({ publicKeys: "bxp1.…" }));
 * const response = await secureFetch("/api/payments", {
 *   method: "POST",
 *   headers: { "Content-Type": "application/json" },
 *   body: JSON.stringify({ card: "4242 4242 4242 4242" }),
 * });
 * const receipt = await response.json();
 * ```
 *
 * The method, the address, every other header, and the reply's status and
 * headers are not encrypted. The method, the path, the query and the status
 * are checked against sealed copies, so changing one on the way is an error.
 * The host and the headers are not: anyone on the way can change them, and can
 * read a cookie or an `Authorization` header and use it.
 *
 * - A successful reply that is not encrypted is refused with a
 *   {@link PlaintextReplyError}, one without a body (a 204, a 304, any reply
 *   to a `HEAD`) as well. A plain error, such as a proxy's 502, is answered
 *   with `encrypted: false`: check `encrypted` before believing what an error
 *   says.
 * - No error, encrypted or not, says that the request did not run: the one
 *   that ran may be a copy of it, or its reply may have been held back. For
 *   anything that must not happen twice, put an idempotency key in the body.
 * - A body that arrives in pieces (NDJSON, server-sent events) is opened as it
 *   arrives. One that was cut off fails where it is read.
 * - When a function loads the public key and the server no longer has it, the
 *   key is loaded again and the request sent once more, with the same id. The
 *   server did not open the first one, unless somebody on the way forged that
 *   answer: the `replay` option of `encryptedRoute()` then refuses the second.
 * - `integrity` is refused: it would be compared with the encrypted reply. So
 *   is a `Content-Encoding` header: a body goes uncompressed.
 * - `statusText` is empty: it is the one part of the status that is not checked.
 * - A body is held in memory whole, so one over `maxBytes` (10 MiB by default)
 *   is refused with a `RangeError`, before anything is encrypted.
 *
 * @param encryptor What `createEncryptor()` returned.
 * @param options   What sends the request, how large it may be, and what
 *   is told of each exchange.
 * @throws {TypeError} for an encryptor made by something else, or a
 *   `maxBytes` that is not a whole number above 0.
 */
export function encryptedFetch(
  encryptor: Encryptor,
  options: EncryptedFetchOptions = {},
): (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<EncryptedResponse> {
  if (!isSealing(encryptor))
    throw new TypeError(
      "encryptedFetch() takes what createEncryptor() returns",
    );
  const seal = encryptor["~seal"];
  const maxBytes = checkMaxBytes(options.maxBytes);
  const { onExchange } = options;
  const check = (size: number): void => {
    if (size > maxBytes)
      throw new RangeError(
        `The request was not sent: its body is over maxBytes, ${maxBytes} bytes`,
      );
  };
  return async (input, init) => {
    // Before a large file is read, where its size is known.
    check(sizeOf(init?.body));
    // Bun's declarations have a signature for an address and one for a
    // `Request`, none for a URL nor for either.
    const request =
      input instanceof Request
        ? new Request(input, init)
        : new Request(String(input), init);
    const { method, referrer, referrerPolicy, signal } = request;
    if (request.integrity)
      throw new TypeError(
        "encryptedFetch() cannot check integrity: the reply arrives encrypted",
      );
    if (request.headers.has("content-encoding"))
      throw new TypeError(
        "encryptedFetch() cannot send a Content-Encoding: leave the body uncompressed",
      );
    // A GET has no body to take, though it may have been given a type.
    const mayHaveBody = method !== "GET" && method !== "HEAD";
    // Before the body: Bun 1.4.2 no longer knows a form's type after it.
    const type = mayHaveBody ? request.headers.get("content-type") : null;
    const bytes = new Uint8Array(
      mayHaveBody ? await request.arrayBuffer() : new ArrayBuffer(0),
    );
    check(bytes.length);
    // The server refuses a message that is not where its content belongs.
    const inBody = type !== null || bytes.length > 0;
    const { pathname, search } = new URL(request.url);
    const head: RequestHead = {
      m: method,
      p: pathname,
      ...(search === "" ? {} : { q: search.slice(1) }),
      ...(type === null ? {} : { t: type }),
      at: Date.now(),
      id: toBase64Url(crypto.getRandomValues(new Uint8Array(MESSAGE_ID_BYTES))),
    };
    // Sealed again for another key, it is the same request, with the same id
    // and time: the server that has seen it knows it for as long as it counts.
    const content = joinContent(head, bytes);
    /** `response`, once `onExchange` has been told of it. */
    const answer = (response: EncryptedResponse): EncryptedResponse => {
      if (onExchange)
        // Async, so that a throw is caught as a rejection is; called at once.
        (async () =>
          onExchange({
            request: new Request(
              request,
              inBody || request.bodyUsed ? { body: bytes } : {},
            ),
            // With what `marked()` defined on the reply.
            reply: copyMarks(response.clone(), response),
          }))().catch((error: unknown) => {
          // The page's console: a debugging hook that fails must be seen.
          // eslint-disable-next-line no-console
          console.error("onExchange threw; the exchange went on", error);
        });
      return response;
    };

    const send = ({ message }: SealedMessage): Promise<Response> => {
      const headers = new Headers(request.headers);
      if (inBody) headers.set("Content-Type", MEDIA_TYPE);
      else headers.set(MESSAGE_HEADER, toBase64Url(message));
      const { fetch = globalThis.fetch } = options;
      return fetch(
        new Request(request, {
          headers,
          // A copy made with anything new in it forgets these two.
          referrer,
          referrerPolicy,
          // A body that was read needs another in its place, even an empty one.
          ...(inBody
            ? { body: message }
            : request.bodyUsed
              ? { body: bytes }
              : {}),
        }),
      );
    };

    let sealed = await unlessAborted(signal, seal(content));
    let response = await send(sealed);
    if (
      response.status === 422 &&
      !hasSealedBody(response) &&
      // The reply to a HEAD has no body to say it in.
      (method === "HEAD" || (await isUnknownKey(response)))
    ) {
      const again = await unlessAborted(signal, seal(content, sealed.key));
      // The same key again would be refused again.
      if (again.key.id !== sealed.key.id) {
        void response.body?.cancel().catch(() => {});
        sealed = again;
        response = await send(sealed);
      }
    }

    const { status, url, redirected } = response;
    if (response.type === "opaqueredirect")
      return answer(marked(response, { encrypted: false }));
    const headers = new Headers(response.headers);
    // Without a body, the sealed head is in a header.
    const bodiless = method === "HEAD" || BODILESS.includes(status);
    const inHeader = bodiless ? headers.get(MESSAGE_HEADER) : null;
    if (bodiless ? inHeader === null : !hasSealedBody(response)) {
      if (status >= 400) return answer(marked(response, { encrypted: false }));
      void response.body?.cancel().catch(() => {});
      throw new PlaintextReplyError(status);
    }
    const stream =
      inHeader === null
        ? response.body
        : new Response(fromBase64Url(inHeader)).body;
    if (stream === null) throw new DecryptionError("DECRYPTION_FAILED");
    const reply = await openReply(stream, sealed);
    const { body } = reply;
    if (reply.head.s !== status) {
      if (body instanceof ReadableStream) void body.cancel().catch(() => {});
      throw new DecryptionError("DECRYPTION_FAILED");
    }
    for (const name of ["Content-Length", MESSAGE_HEADER]) headers.delete(name);
    // Only what was sealed: anyone on the way may have written the rest.
    const { t, d } = reply.head;
    for (const [name, value] of [
      ["Content-Type", t],
      ["Content-Disposition", d],
    ] as const)
      if (value === undefined) headers.delete(name);
      else headers.set(name, value);
    return answer(
      marked(
        // Without the statusText, which anyone on the way may have written.
        new Response(bodiless ? null : body, { status, headers }),
        { encrypted: true, url, redirected },
      ),
    );
  };
}
