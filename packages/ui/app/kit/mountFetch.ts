/**
 * The `fetch` a mounted UI's clients send through (`mountFetch`), in a
 * module of its own: no DOM and no React, so a served page that encrypts
 * loads it with the encryptor, and the mount module re-exports it.
 */
import type { MountOptions } from "../../lib/kit/browser/mount.ts";

/** A `fetch` as the UIs' API clients take it. */
export type MountFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

/** What sends an encrypted request: `encryptedFetch()`, as the encryptor loads it. */
type EncryptedSend = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The `RequestInit` of `request`, for a host's `fetch(url, init)`: what
 * `encryptedFetch()` sends is a `Request`, and the host's `fetch` takes the
 * shape the UI's clients send in. Its body is the encrypted bytes.
 */
async function initOf(request: Request): Promise<RequestInit> {
  const init: RequestInit = {
    method: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    signal: request.signal,
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = new Uint8Array(await request.arrayBuffer());
  }
  // What encryptedFetch() keeps from the UI's request (a DOM without them reports none).
  for (const name of [
    "credentials",
    "redirect",
    "referrer",
    "referrerPolicy",
    "cache",
    "mode",
  ] as const) {
    const value = request[name];
    if (typeof value === "string" && value !== "")
      Object.assign(init, { [name]: value });
  }
  return init;
}

/**
 * The `fetch` a mounted UI's clients send through: the host's `headers()`,
 * called per request, under the client's own (which win: `Accept`, the
 * CSRF header), and the host's `credentials` when it set them. It sends
 * through the host's `fetch`, else the global one looked up per call; with
 * an `encryptor`, through `encryptedFetch()`, which the encryptor loads at
 * the first request (again at the next, when that load failed), sending the
 * encrypted request through the host's `fetch` when there is one.
 */
export function mountFetch(
  options: Pick<
    MountOptions,
    "headers" | "credentials" | "fetch" | "encryptor"
  >,
): MountFetch {
  const hostFetch = options.fetch;
  const plain: MountFetch =
    hostFetch ?? ((input, init) => globalThis.fetch(input, init));
  const { encryptor } = options;
  let loading: Promise<EncryptedSend> | undefined;
  const send: MountFetch =
    encryptor === undefined
      ? plain
      : async (input, init) => {
          loading ??= encryptor["~fetch"](
            hostFetch === undefined
              ? undefined
              : {
                  fetch: async (request) =>
                    hostFetch(request.url, await initOf(request)),
                },
          ).catch((error: unknown) => {
            loading = undefined;
            throw error;
          });
          return (await loading)(input, init);
        };
  return (input, init) => {
    const headers = new Headers(options.headers?.());
    new Headers(init.headers).forEach((value, name) => {
      headers.set(name, value);
    });
    return send(input, {
      ...init,
      // A plain object, as the clients send theirs (names lower-cased).
      headers: Object.fromEntries(headers.entries()),
      ...(options.credentials === undefined
        ? {}
        : { credentials: options.credentials }),
    });
  };
}
