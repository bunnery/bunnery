/**
 * `@bunnery/client` middleware that signs each request (RFC 9421), proves
 * possession of a DPoP key (RFC 9449), or adds a `Content-Digest`
 * (RFC 9530). Browser-safe, on WebCrypto.
 */
import type { ClientMiddleware } from "@bunnery/client";
import type {
  DpopOptions,
  SignRequestsOptions,
  WithContentDigestOptions,
} from "./types";
import { checkDigestAlgorithm, contentDigest } from "../digest";
import { createDpopProof } from "../dpop";
import { signRequest } from "../sign";

export type {
  DpopOptions,
  SignRequestsOptions,
  WithContentDigestOptions,
} from "./types";

/** A copy of `request` with its body read once, so it can be read again and sent. */
async function withBody(
  request: Request,
): Promise<{ request: Request; body: Uint8Array | null }> {
  if (request.body === null) return { request, body: null };
  const body = new Uint8Array(await request.arrayBuffer());
  return { request: new Request(request, { body }), body };
}

/**
 * Signs each request a `@bunnery/client` client sends, with
 * `signRequest()`: every attempt, a retry included, gets its own `created`
 * and nonce.
 *
 * Put it **last** in `middleware`, so that it signs the request as sent:
 * a middleware after it that changes a covered header or the URL breaks
 * the signature.
 *
 * ```ts
 * const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "Ed25519" }, false, ["sign"]);
 * const api = createClient<Routes>({
 *   baseUrl: "https://api.example.com",
 *   middleware: [signRequests({ alg: "ed25519", key, keyId: "k1" })],
 * });
 * ```
 *
 * The options are checked on the first request, by `signRequest()`.
 */
export function signRequests(options: SignRequestsOptions): ClientMiddleware {
  return async (ctx, next) => {
    ctx.request = await signRequest(ctx.request, options);
    return next();
  };
}

/**
 * Sends a DPoP proof (RFC 9449) with each request, made with `key`: a
 * request carrying `Authorization: Bearer <token>` goes out as
 * `Authorization: DPoP <token>`, with the proof bound to that token; a
 * request with no token (a token request) carries a proof alone, and the
 * token that comes back is bound to the key.
 *
 * Put it after the token is set (`@bunnery/client`'s `auth` sets it before
 * any middleware) and before `signRequests()`, so that the signature
 * covers the proof when it covers `dpop`.
 *
 * ```ts
 * const key = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
 * const api = createClient<Routes>({ baseUrl, auth: { token: () => accessToken }, middleware: [dpop({ key })] });
 * ```
 *
 * A key that is not Ed25519 or ECDSA P-256 is a `TypeError` on the first
 * request.
 */
export function dpop(options: DpopOptions): ClientMiddleware {
  const { key } = options;
  return async (ctx, next) => {
    const authorization = ctx.request.headers.get("authorization");
    const bearer = /^Bearer[\t ]+(\S+)[\t ]*$/i.exec(authorization ?? "");
    const accessToken = bearer?.[1];
    const proof = await createDpopProof({
      key,
      method: ctx.request.method,
      url: ctx.request.url,
      accessToken,
    });
    const headers = new Headers(ctx.request.headers);
    headers.set("dpop", proof);
    if (accessToken !== undefined)
      headers.set("authorization", `DPoP ${accessToken}`);
    const { request } = await withBody(ctx.request);
    ctx.request = new Request(request, { headers });
    return next();
  };
}

/**
 * Adds a `Content-Digest` (RFC 9530) to each request with a body that has
 * none, so a server can check the body arrived as sent. `signRequests()`
 * adds one itself; this is for a client that does not sign, or signs some
 * other way.
 *
 * ```ts
 * createClient<Routes>({ baseUrl, middleware: [withContentDigest({ algorithm: "sha-512" })] });
 * ```
 *
 * An `algorithm` other than `"sha-256"` or `"sha-512"` is a `TypeError`.
 */
export function withContentDigest(
  options: WithContentDigestOptions = {},
): ClientMiddleware {
  const algorithm = checkDigestAlgorithm(options.algorithm ?? "sha-256");
  return async (ctx, next) => {
    if (ctx.request.body === null || ctx.request.headers.has("content-digest"))
      return next();
    const { request, body } = await withBody(ctx.request);
    if (body === null || body.length === 0) {
      ctx.request = request;
      return next();
    }
    const headers = new Headers(request.headers);
    headers.set("content-digest", await contentDigest(body, algorithm));
    ctx.request = new Request(request, { headers });
    return next();
  };
}
