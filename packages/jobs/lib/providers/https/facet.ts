import type { ExecuteFacet } from "../../provider/index";
import { exchangeTransport, ProviderError } from "../../provider/index";

/**
 * The `https` execute facet: each request sent with `fetch`, as it is. What
 * `httpsExecute` configures, and what a remote worker given a plain `url`
 * uses.
 */

/** No invocation limit of its own: the executor's `maxDurationMs` decides. Held at 24 h. */
export const HTTPS_MAX_DURATION_MS = 86_400_000;

/** No request limit of its own: the executor's `maxBodyBytes` decides. Held at 64 MiB. */
export const HTTPS_MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

/** Host names `http:` is accepted for. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** The facet's own settings, after validation. */
export interface HttpsFacetOptions {
  /** The executor's URL, when the facet should locate it (`httpsExecute`); unset, the target's `url` is used. */
  readonly url?: URL;
  /** Headers set on every request, lower-cased names, before it is sent. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** A transport error made to read as a sentence. */
function messageOf<TError>(error: TError): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether a URL reaches only this machine, so `http:` keeps the traffic local. */
export function isLoopback(url: URL): boolean {
  return LOOPBACK.test(url.hostname);
}

/**
 * Builds the facet. A request that cannot be sent (a refused connection, a
 * reset, a timeout) is a `transient` `ProviderError` whose cause is what
 * `fetch` threw; any answer, whatever its status, is returned as it is.
 */
export function httpsFacet(options: HttpsFacetOptions = {}): ExecuteFacet {
  const { url, headers } = options;
  return exchangeTransport({
    binding: "http",
    maxDurationMs: HTTPS_MAX_DURATION_MS,
    maxMessageBytes: HTTPS_MAX_MESSAGE_BYTES,
    // TLS, or http: to a loopback address, which the URL rules allow alone.
    confidential: true,
    // `fetch` hands back the answer's body as it arrives, so a streamed
    // answer is seen frame by frame.
    streaming: true,
    ...(url === undefined
      ? {}
      : {
          locate: async () => ({ url: url.href }),
        }),
    send: async (request, context) => {
      if (headers !== undefined) {
        for (const [name, value] of Object.entries(headers)) {
          request.headers.set(name, value);
        }
      }
      try {
        return await context.fetch(request, {
          redirect: "manual",
          signal: context.signal,
        });
      } catch (error) {
        throw new ProviderError(
          `the request failed: ${messageOf(error)}`,
          "transient",
          { cause: error },
        );
      }
    },
  });
}
