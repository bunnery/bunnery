/**
 * `partnerVerification()`: the checks each partner call goes through, in a
 * fixed order, the cheap and stateless ones first, the cryptography next,
 * and the replay claims last, so a forged call cannot fill the replay store.
 */
import type {
  BunRequest,
  BunResponse,
  NextFunction,
  TrustProxyFn,
} from "@bunnery/common";
import type { ReplayStore } from "@bunnery/signatures";
import type { CompiledClient } from "./compile";
import type {
  PartnerClient,
  PartnerProblem,
  PartnerToken,
  PartnerVerification,
  PartnerVerificationOptions,
  VerifiedPartner,
} from "./types";
import { createHash } from "node:crypto";
import { readError } from "@bunnery/contract";
import { isRecord } from "../policy/unchecked";
import type { Unchecked } from "../policy/unchecked";
import {
  ConfigError,
  compileTrustProxy,
  isArray,
  normalizeIpAddress,
  resolveClientAddress,
} from "@bunnery/common";
import {
  verifyDpopProof,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { parseAddress } from "../ip/address";
import { certificateBound, clientCertificate } from "./certificate";
import { CompiledClients } from "./compile";
import { refuse, statusOf } from "./problems";
import type { Outcome } from "./recording";
import { createRecording } from "./recording";
import { createAuthenticator } from "./token";

/** The most proxies a verification trusts. */
export const MAX_PROXIES = 20;

/** How long a DPoP `jti` is kept: the proof's window (300 s) and the skew (30 s). */
const DPOP_JTI_TTL_MS = 330_000;

/** The least time between two logs of the replay store failing. */
const STORE_LOG_INTERVAL_MS = 10_000;

/** The most origins a `publicOrigin` function's answers are kept parsed. */
const ORIGINS_MAX = 64;

/** Each verified call's partner, for {@link partnerOf}. */
const VERIFIED = new WeakMap<object, VerifiedPartner>();

/**
 * What `partnerVerification().requests()` verified about `req`: the client,
 * the key id that signed it, its address and what its token was bound to.
 * `undefined` for a call it did not let through, or never saw.
 *
 * ```ts
 * app.get("/partner/orders", (req, res) => res.json(listOrders(partnerOf(req)!.client.id)));
 * ```
 */
export function partnerOf(req: BunRequest): VerifiedPartner | undefined {
  return VERIFIED.get(req);
}

/** The origin of `value`, or `undefined` when it is not an `http:` or `https:` origin alone. */
export function parseOrigin(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search !== "" ||
    url.hash !== ""
  )
    return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  return url.origin;
}

/** A refusal: the problem, and what to append to its text. */
interface Refusal {
  /** The problem. */
  readonly code: PartnerProblem;
  /** Why, for the partner's developer. */
  readonly reason: string | undefined;
  /** The server's signature base, for `debugSignatureBase`. */
  readonly base: string | undefined;
}

/** A refusal without a reason or a base. */
function refusal(
  code: PartnerProblem,
  reason?: string,
  base?: string,
): Refusal {
  return { code, reason, base };
}

/** The components a route requires besides the client's, and the client's list with them, made once per list. */
interface RouteComponents {
  /** The names, for a refusal's detail. */
  readonly names: string;
  /** The client's components with the route's added (the same array for the same client list). */
  readonly with: (client: readonly string[]) => readonly string[];
}

/** A component name: a lower-case field name or a derived component. */
const COMPONENT_NAME = /^(?:@[a-z-]{1,32}|[\da-z!#$%&'*+.^_`|~-]{1,64})$/;

/** The most components a route requires. */
const MAX_ROUTE_COMPONENTS = 16;

/**
 * Checks `requests()`'s options once, at setup: `undefined` when the route
 * adds no component.
 */
function routeComponents<TOptions>(
  options: TOptions,
): RouteComponents | undefined {
  const fail = (): never => {
    throw new ConfigError(
      `partnerVerification().requests(): components must be a list of at most ${MAX_ROUTE_COMPONENTS} lower-case field names or derived components such as "@authority" (not "@signature-params")`,
    );
  };
  if (!isRecord(options))
    throw new ConfigError(
      "partnerVerification().requests(): expected an options object, { components }",
    );
  for (const key of Object.keys(options))
    if (key !== "components")
      throw new ConfigError(
        `partnerVerification().requests(): ${key} is not an option: components is`,
      );
  const components = options.components;
  if (components === undefined) return undefined;
  if (!isArray(components) || components.length > MAX_ROUTE_COMPONENTS)
    return fail();
  const list: string[] = [];
  for (const name of components) {
    if (
      typeof name !== "string" ||
      !COMPONENT_NAME.test(name) ||
      name === "@signature-params"
    )
      fail();
    else list.push(name);
  }
  if (list.length === 0) return undefined;
  const required = Object.freeze([...new Set(list)]);
  const merged = new WeakMap<readonly string[], readonly string[]>();
  return {
    names: required.join(", "),
    with: (client) => {
      let out = merged.get(client);
      if (out === undefined) {
        out = Object.freeze([
          ...client,
          ...required.filter((name) => !client.includes(name)),
        ]);
        merged.set(client, out);
      }
      return out;
    },
  };
}

/** The `Authorization` scheme and token of a call, both `undefined` when it has none of the two. */
function authorizationOf(field: string | null): {
  readonly scheme: "Bearer" | "DPoP" | undefined;
  readonly value: string | undefined;
} {
  if (field === null) return { scheme: undefined, value: undefined };
  const space = field.indexOf(" ");
  if (space <= 0) return { scheme: undefined, value: undefined };
  const name = field.slice(0, space).toLowerCase();
  const value = field.slice(space + 1).trim();
  if (name === "bearer") return { scheme: "Bearer", value };
  if (name === "dpop") return { scheme: "DPoP", value };
  return { scheme: undefined, value: undefined };
}

/** The replay key of `value` for `kind` and a client: fixed length, whatever the partner sent. */
function replayKey(
  kind: "sig" | "dpop",
  clientId: string,
  value: string,
): string {
  return `${kind}:${clientId}:${createHash("sha256").update(value).digest("base64url")}`;
}

/**
 * Checks partners' calls: who their token was issued to, that client's four
 * settings (client authentication, request signing, token binding, the IP
 * allowlist) and the production floor, read from `clients` on every call.
 * Throws @bunnery/common's `ConfigError` for options it cannot use.
 *
 * ```ts
 * const partners = partnerVerification({
 *   clients: (clientId) => registry.get(clientId),
 *   token: (req) => verifyAccessToken(req),
 *   publicOrigin: "https://api.example.com",
 *   proxies: ["10.0.0.0/8"],
 *   replay: replayStore(cache),
 * });
 * app.use("/partner", partners.requests());
 * ```
 *
 * A refusal is problem+json, `{ type, title, status, code, detail }`, with
 * `Cache-Control: no-store`: `401` for the token, the client, the floor,
 * the certificate, DPoP and the signature (with `WWW-Authenticate` for the
 * token's problems), `403` `address-not-allowed`, and `503`
 * `replay-store-unavailable` with `Retry-After` when the replay store fails.
 * A client the callback answers that breaks the rules of a partner client
 * throws a `ConfigError` on its call, which the app's error handler sees.
 */
export function partnerVerification(
  options: PartnerVerificationOptions,
): PartnerVerification {
  if (typeof options !== "object" || options === null)
    throw new ConfigError("partnerVerification(): options are required");
  const { clients, token } = options;
  if (typeof clients !== "function")
    throw new ConfigError(
      "partnerVerification(): clients must be a function from a client id to its PartnerClient",
    );
  if (typeof token !== "function")
    throw new ConfigError(
      "partnerVerification(): token must be a function that answers what the call's access token says",
    );
  const replay: ReplayStore = options.replay;
  // A caller without the types (JavaScript) still gets the refusal.
  const given: Unchecked<"claim"> | undefined = replay;
  if (typeof given?.claim !== "function")
    throw new ConfigError(
      "partnerVerification(): replay must be a replay store, memoryReplayStore() or replayStore(cache)",
    );

  const publicOrigin = options.publicOrigin;
  let fixedOrigin: string | undefined;
  let originFn: ((req: BunRequest) => string) | undefined;
  if (typeof publicOrigin === "function") {
    originFn = publicOrigin;
  } else {
    fixedOrigin = parseOrigin(publicOrigin);
    if (fixedOrigin === undefined)
      throw new ConfigError(
        `partnerVerification(): publicOrigin must be the origin partners address, such as "https://api.example.com", not ${JSON.stringify(publicOrigin)}`,
      );
  }

  const proxies = options.proxies;
  let trust: TrustProxyFn | undefined;
  if (proxies !== undefined) {
    if (
      !Array.isArray(proxies) ||
      proxies.some((entry) => typeof entry !== "string")
    )
      throw new ConfigError(
        "partnerVerification(): proxies must be a list of addresses and ranges",
      );
    if (proxies.length > MAX_PROXIES)
      throw new ConfigError(
        `partnerVerification(): proxies may list at most ${MAX_PROXIES} addresses and ranges`,
      );
    if (proxies.length > 0) {
      try {
        trust = compileTrustProxy(Array.from(proxies));
      } catch (error) {
        throw new ConfigError(
          `partnerVerification(): proxies: ${readError(error).message}`,
        );
      }
    }
  }

  const floor = options.floor ?? "production";
  if (floor !== "production" && floor !== "always" && floor !== "off")
    throw new ConfigError(
      `partnerVerification(): floor must be "production", "always" or "off", not ${JSON.stringify(floor)}`,
    );
  const production = Bun.env.NODE_ENV === "production";
  const enforceFloor =
    floor === "always" || (floor === "production" && production);
  const uniform = options.uniformErrors ?? false;
  if (typeof uniform !== "boolean")
    throw new ConfigError(
      "partnerVerification(): uniformErrors must be true or false",
    );
  const debugBase = options.debugSignatureBase ?? false;
  if (typeof debugBase !== "boolean")
    throw new ConfigError(
      "partnerVerification(): debugSignatureBase must be true or false",
    );
  if (debugBase && production)
    throw new ConfigError(
      "partnerVerification(): debugSignatureBase shows partners what the server signs against, and is refused when NODE_ENV is production",
    );

  const tokenEndpointUrl = options.tokenEndpoint;
  if (tokenEndpointUrl !== undefined) {
    let parsed: URL | undefined;
    try {
      parsed = new URL(tokenEndpointUrl);
    } catch {
      parsed = undefined;
    }
    if (
      parsed === undefined ||
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      parsed.hash !== "" ||
      parsed.search !== ""
    )
      throw new ConfigError(
        `partnerVerification(): tokenEndpoint must be the token endpoint's URL as partners call it, such as "https://api.example.com/oauth/token", not ${JSON.stringify(tokenEndpointUrl)}`,
      );
  }

  const style = { uniform };
  const recording = createRecording(options);
  const compiled = new CompiledClients();
  const origins = new Map<string, string>();
  /** The compiled clients below the floor already logged. */
  const loggedFloor = new WeakSet<CompiledClient>();
  let storeLoggedAt = -Infinity;

  /** Logs a client below the floor, once per compiled client. */
  const logBelowFloor = (req: BunRequest, c: CompiledClient): void => {
    if (loggedFloor.has(c)) return;
    loggedFloor.add(c);
    req.log.error(
      "partner client below the floor refused: it uses neither a client certificate, request signing nor DPoP",
      { client: c.id },
    );
  };

  /** The public origin for `req`. */
  const originOf = (req: BunRequest): string => {
    if (fixedOrigin !== undefined) return fixedOrigin;
    // Set whenever no fixed origin is (checked at setup).
    const answer = originFn!(req);
    let origin = typeof answer === "string" ? origins.get(answer) : undefined;
    if (origin === undefined) {
      origin = parseOrigin(answer);
      if (origin === undefined)
        throw new ConfigError(
          `partnerVerification(): publicOrigin answered ${JSON.stringify(answer)}, which is not an origin such as "https://api.example.com"`,
        );
      if (origins.size >= ORIGINS_MAX) origins.clear();
      origins.set(answer, origin);
    }
    return origin;
  };

  /** The client's address: the socket peer, or behind the listed proxies their word. */
  const addressOf = (req: BunRequest): string => {
    const peer = req.socketAddress?.address ?? "";
    if (trust === undefined) return normalizeIpAddress(peer) ?? "";
    return resolveClientAddress({
      peer,
      forwardedFor: req.getHeader("x-forwarded-for"),
      trust,
    }).clientAddress;
  };

  /** The body as received, read now when the app defers it. */
  const bodyOf = async (req: BunRequest): Promise<Uint8Array | undefined> => {
    let body: Uint8Array | undefined = req.buffer;
    if (body === undefined && req.hasBody) {
      await req.parseBody();
      body = req.buffer;
      if (body === undefined && req.hasBody)
        throw new ConfigError(
          "partnerVerification(): a signed request's Content-Digest is checked over the body's bytes, and the app keeps only the parsed body: leave retainBuffer on",
        );
    }
    return body;
  };

  /** Runs every check on `req`; the refusal, or what was verified. `seen` gets the client and the address once known. */
  const check = async (
    req: BunRequest,
    scheme: "Bearer" | "DPoP" | undefined,
    tokenValue: string | undefined,
    seen: { client: PartnerClient | undefined; address: string | undefined },
    route: RouteComponents | undefined,
  ): Promise<Refusal | VerifiedPartner> => {
    // 0. The app's token check.
    const said: PartnerToken | undefined = await token(req);
    if (said === undefined || said === null)
      return refusal(
        tokenValue === undefined ? "token-missing" : "token-invalid",
      );
    const clientId = said.clientId;
    if (typeof clientId !== "string" || clientId.length === 0)
      return refusal("token-invalid");

    // 0b. The client, live.
    const client: PartnerClient | undefined = await clients(clientId);
    if (client === undefined || client === null || client.id !== clientId)
      return refusal("client-unknown");
    const now = Date.now();
    const c = compiled.get(client, now);
    seen.client = client;
    const address = addressOf(req);
    seen.address = address;
    if (!c.active) return refusal("client-inactive");

    // 0c. The floor.
    if (enforceFloor && c.belowFloor) {
      logBelowFloor(req, c);
      return refusal("client-below-floor");
    }

    // 1. The address.
    if (c.allowlist !== undefined) {
      const parsed = parseAddress(address);
      if (parsed === null || c.allowlist.match(parsed).length === 0)
        return refusal("address-not-allowed");
    }

    // 2. The certificate the token is bound to.
    const cnf = said.confirmation;
    let binding: VerifiedPartner["binding"] = "none";
    if (c.binding === "certificate" || cnf?.["x5t#S256"] !== undefined) {
      const certificate = clientCertificate(req);
      if (certificate === undefined) return refusal("certificate-missing");
      if (!certificateBound(cnf, certificate))
        return refusal("certificate-binding-mismatch");
      binding = "certificate";
    }

    // 3. DPoP.
    const origin = originOf(req);
    const url = origin + req.originalUrl;
    let dpopJti: string | undefined;
    if (c.binding === "dpop" || cnf?.jkt !== undefined) {
      if (scheme !== "DPoP") return refusal("dpop-required");
      const proof = req.getHeader("dpop");
      if (proof === null)
        return refusal("dpop-proof-invalid", "the request has no DPoP header");
      if (proof.includes(","))
        return refusal(
          "dpop-proof-invalid",
          "the request has more than one DPoP header",
        );
      const jkt = cnf?.jkt;
      const result = verifyDpopProof(proof, {
        method: req.method,
        url,
        accessToken: tokenValue,
        jkt,
        now,
      });
      if (!result.ok)
        return result.code === "dpop-key-mismatch"
          ? refusal("dpop-key-mismatch")
          : refusal("dpop-proof-invalid", result.reason);
      if (
        c.since !== -Infinity &&
        !(typeof said.issuedAt === "number" && said.issuedAt >= c.since)
      )
        return refusal("dpop-token-predates-requirement");
      if (jkt === undefined)
        return refusal(
          "dpop-key-mismatch",
          "the access token is not bound to a DPoP key",
        );
      dpopJti = result.jti;
      binding = "dpop";
    }

    // 4. The request signature.
    let keyId: string | undefined;
    let nonce: string | undefined;
    let nonceTtlMs = 0;
    if (c.signing === undefined && route !== undefined)
      return refusal(
        "signature-components",
        `this route takes only signed calls, covering ${route.names}, and the client does not sign`,
      );
    if (c.signing !== undefined) {
      const keys = c.keys;
      const result = verifyRequestSignature(
        {
          method: req.method,
          url,
          headers: req.headersObj,
          body: await bodyOf(req),
        },
        {
          alg: c.signing,
          keys: (id) => {
            const key = keys.get(id);
            return key !== undefined &&
              now >= key.notBefore &&
              now < key.notAfter
              ? key.key
              : undefined;
          },
          tag: c.tag,
          components:
            route === undefined ? c.components : route.with(c.components),
          now,
        },
      );
      if (!result.ok)
        return refusal(
          result.code,
          result.detail,
          debugBase && result.code === "signature-invalid"
            ? result.base
            : undefined,
        );
      keyId = result.keyId;
      nonce = result.nonce;
      nonceTtlMs = result.nonceTtlMs;
    }

    // Last, the claims: a call that failed any check above claimed nothing.
    try {
      if (
        dpopJti !== undefined &&
        !(await replay.claim(replayKey("dpop", c.id, dpopJti), DPOP_JTI_TTL_MS))
      )
        return refusal("dpop-replay");
      if (
        nonce !== undefined &&
        !(await replay.claim(replayKey("sig", c.id, nonce), nonceTtlMs))
      )
        return refusal("signature-replay");
    } catch (error) {
      if (now - storeLoggedAt >= STORE_LOG_INTERVAL_MS) {
        storeLoggedAt = now;
        req.log.error(
          "partner replay store failed: partner calls are refused with 503",
          {
            error,
          },
        );
      }
      return refusal("replay-store-unavailable");
    }
    return { client, keyId, address, binding };
  };

  /** The middleware for a route that requires `route`'s components too (none: `undefined`). */
  const middlewareFor =
    (route: RouteComponents | undefined) =>
    async (
      req: BunRequest,
      res: BunResponse,
      next: NextFunction,
    ): Promise<void> => {
      const { scheme, value } = authorizationOf(req.getHeader("authorization"));
      const seen: {
        client: PartnerClient | undefined;
        address: string | undefined;
      } = { client: undefined, address: undefined };
      const outcome = await check(req, scheme, value, seen, route);
      if ("code" in outcome) {
        refuse(res, outcome.code, style, scheme, outcome.reason, outcome.base);
        if (recording !== undefined) {
          const recorded: Outcome = {
            endpoint: "requests",
            client: seen.client,
            address: seen.address ?? addressOf(req),
          };
          recording.refused(
            req,
            recorded,
            outcome.code,
            statusOf(outcome.code),
            outcome.reason,
          );
        }
        return;
      }
      VERIFIED.set(req, outcome);
      recording?.verified(
        req,
        "requests",
        outcome.client,
        outcome.address,
        outcome.keyId,
      );
      next();
    };

  const middleware = middlewareFor(undefined);

  const authenticator = createAuthenticator({
    clients,
    compiled,
    replay,
    tokenEndpoint: tokenEndpointUrl,
    enforceFloor,
    uniform,
    addressOf,
    bodyOf,
    onBelowFloor: logBelowFloor,
    recording,
  });

  return {
    requests: (options) => {
      if (options === undefined) return middleware;
      const route = routeComponents(options);
      return route === undefined ? middleware : middlewareFor(route);
    },
    authenticateClient: authenticator.authenticateClient,
    tokenEndpoint: authenticator.tokenEndpoint,
  };
}
