/**
 * What the partner tests share: keys made at load (no key material is kept
 * in the repository), a client builder, an app behind
 * `partnerVerification().requests()`, and requests signed for the public
 * URL and sent to the internal one, as a proxy would forward them.
 */
import { BunRouter, createTestLogger } from "@bunnery/common";
import type { BunRequest, LogEvent } from "@bunnery/common";
import { createDpopProof, signRequest } from "@bunnery/signatures";
import type { ReplayStore } from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";
import {
  fromThumbprint,
  setClientCertificate,
} from "@bunnery/common/lib/mtls/certificate";
import { partnerOf, partnerVerification } from "../../lib/partners/index";
import type {
  Ed25519PublicJwk,
  PartnerClient,
  PartnerToken,
  PartnerVerification,
  PartnerVerificationOptions,
} from "../../lib/partners/index";

/** What partners address. */
export const ORIGIN = "https://api.example.test";

/** Where the app really listens, behind the proxy. */
export const INTERNAL = "http://10.0.0.7:3000";

/** The token endpoint, as partners call it. */
export const TOKEN_ENDPOINT = `${ORIGIN}/oauth/token`;

/** A partner's address. */
export const PARTNER_IP = "203.0.113.9";

/** An Ed25519 key pair, its public half as a JWK. */
export async function ed25519Pair(): Promise<{
  readonly pair: CryptoKeyPair;
  readonly jwk: Ed25519PublicJwk;
}> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    pair,
    jwk: { kty: "OKP", crv: "Ed25519", x: exported.x as string },
  };
}

/** The signing key every test client registers as `k1`. */
export const SIGNING = await ed25519Pair();
/** A second key, for rotations and wrong keys. */
export const SIGNING_2 = await ed25519Pair();
/** A DPoP key pair. */
export const DPOP_KEY = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
/** Another DPoP key pair. */
export const DPOP_KEY_2 = (await crypto.subtle.generateKey(
  { name: "Ed25519" },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;

/** An HMAC signing secret, 32 bytes. */
export const HMAC_SECRET = crypto.getRandomValues(new Uint8Array(32));

/** A certificate thumbprint, as `./mtls` writes one. */
export const THUMBPRINT_A = "A".repeat(43);
/** Another. */
export const THUMBPRINT_B = `${"B".repeat(42)}A`;

/** A client that signs with Ed25519 (above the floor), with `overrides` applied. */
export function client(overrides: Partial<PartnerClient> = {}): PartnerClient {
  return {
    id: "acme-orders",
    partner: "acme",
    active: true,
    revision: 1,
    clientAuth: {
      method: "client_secret",
      secrets: [{ keyId: "s1", sha256: "0".repeat(64) }],
    },
    requestSigning: {
      alg: "ed25519",
      keys: [{ keyId: "k1", jwk: SIGNING.jwk }],
    },
    tokenBinding: { mode: "none" },
    ipAllowlist: [],
    ...overrides,
  };
}

/** The tokens the test app's `token` callback knows: by value. */
export type Tokens = Record<string, PartnerToken>;

/** An app with `requests()` on `/partner`, and what each call verified. */
export function app(
  clients: PartnerVerificationOptions["clients"],
  tokens: Tokens,
  options: Partial<PartnerVerificationOptions> = {},
  routerOptions: ConstructorParameters<typeof BunRouter>[0] = {},
  routeOptions?: Parameters<PartnerVerification["requests"]>[0],
): {
  readonly router: BunRouter;
  readonly events: LogEvent[];
} {
  const { logger, events } = createTestLogger();
  const router = new BunRouter(routerOptions);
  router.setLogger(logger);
  // Stands in for `./mtls`' sources: a test names the certificate a
  // verified source would have decided ("listener": the handshake's, which
  // cannot say which certificate it was).
  router.use((req: BunRequest, _res, next) => {
    const thumbprint = req.getHeader("x-test-certificate");
    if (thumbprint !== null)
      setClientCertificate(
        req,
        thumbprint === "listener"
          ? { ...fromThumbprint("", "listener"), thumbprint: undefined }
          : fromThumbprint(thumbprint, "proxy"),
      );
    next();
  });
  const partners = partnerVerification({
    clients,
    token: (req) => {
      const field = req.getHeader("authorization");
      if (field === null) return undefined;
      return tokens[field.slice(field.indexOf(" ") + 1)];
    },
    publicOrigin: ORIGIN,
    replay: memoryReplayStore(),
    floor: "off",
    tokenEndpoint: TOKEN_ENDPOINT,
    ...options,
  });
  router.use("/partner", partners.requests(routeOptions));
  router.post(
    "/oauth/token",
    partners.tokenEndpoint(
      ({ client, keyId, method, confirmation, tokenType }) => ({
        access_token: `token-for-${client.id}`,
        token_type: tokenType,
        expires_in: 600,
        ...(confirmation === undefined ? {} : { cnf: confirmation }),
        key_id: keyId,
        method,
      }),
    ),
  );
  router.all("/partner/{*rest}", (req, res) => {
    const verified = partnerOf(req);
    res.json({
      client: verified?.client.id,
      keyId: verified?.keyId,
      address: verified?.address,
      binding: verified?.binding,
    });
  });
  return { router, events };
}

/** What a test request is: its path from the origin, and how it is sent. */
export interface Call {
  /** The path and query, `/partner/orders?b=2&a=1`. */
  readonly path?: string;
  /** The method. Default `GET`. */
  readonly method?: string;
  /** The body, JSON. Default: none. */
  readonly body?: string;
  /** Fields. */
  readonly headers?: Record<string, string>;
  /** The socket peer. Default {@link PARTNER_IP}. */
  readonly from?: string;
  /** Signs it with these options (`false` to leave it unsigned). Default: Ed25519 with `k1`. */
  readonly sign?: false | Partial<Parameters<typeof signRequest>[1]>;
  /** The origin the partner signs. Default {@link ORIGIN}. */
  readonly signedOrigin?: string;
  /** The body the app receives, when not the one signed. Default: {@link body}. */
  readonly sentBody?: string;
  /** Changes the signed request before it is sent. */
  readonly tamper?: (request: Request) => Request;
}

/** `call` as the partner sends it: for the public URL, signed unless `sign` is `false`. */
export async function signed(call: Call = {}): Promise<Request> {
  const path = call.path ?? "/partner/orders";
  const headers = new Headers(call.headers);
  if (call.body !== undefined && !headers.has("content-type"))
    headers.set("content-type", "application/json");
  let request = new Request((call.signedOrigin ?? ORIGIN) + path, {
    method: call.method ?? "GET",
    headers,
    body: call.body,
  });
  if (call.sign !== false)
    request = await signRequest(request, {
      alg: "ed25519",
      key: SIGNING.pair.privateKey,
      keyId: "k1",
      ...call.sign,
    });
  return call.tamper === undefined ? request : call.tamper(request);
}

/** Delivers the partner's `request` to the app's internal URL, as a proxy forwards it, with `call.sentBody` in place of the body when given. */
export function deliver(
  router: BunRouter,
  request: Request,
  call: Call = {},
): Promise<Response> {
  const path = call.path ?? "/partner/orders";
  return router.fetch(
    new Request(INTERNAL + path, {
      method: call.method ?? "GET",
      headers: request.headers,
      body: call.sentBody ?? call.body,
    }),
    { remoteAddress: call.from ?? PARTNER_IP },
  );
}

/** Sends `call` to `router`: signed for the public URL, sent to the internal one. */
export async function send(
  router: BunRouter,
  call: Call = {},
): Promise<Response> {
  return deliver(router, await signed(call), call);
}

/** A DPoP proof for `path` and `token`, made now. */
export function proof(
  token: string,
  options: {
    path?: string;
    method?: string;
    key?: CryptoKeyPair;
    now?: number;
  } = {},
): Promise<string> {
  return createDpopProof({
    key: options.key ?? DPOP_KEY,
    method: options.method ?? "GET",
    url: ORIGIN + (options.path ?? "/partner/orders"),
    accessToken: token,
    now: options.now,
  });
}

/** A replay store that records each claim, over a memory store. */
export function spyStore(
  inner: ReplayStore = memoryReplayStore(),
): ReplayStore & {
  readonly claims: string[];
} {
  const claims: string[] = [];
  return {
    claims,
    claim: (id, ttlMs) => {
      claims.push(id);
      return inner.claim(id, ttlMs);
    },
  };
}

/** What the fixture's handler answers: `partnerOf(req)`, flattened. */
export async function verified(response: Response): Promise<{
  readonly client?: string;
  readonly keyId?: string;
  readonly address?: string;
  readonly binding?: string;
}> {
  return (await response.json()) as never;
}

/** The problem+json body of a refusal. */
export async function problem(response: Response): Promise<{
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  readonly base?: string;
}> {
  return (await response.json()) as never;
}
