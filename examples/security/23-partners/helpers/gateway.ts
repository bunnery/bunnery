/**
 * The partner gateway the examples in this folder call: a `BunRouter` with
 *
 * - `forwardedClientCertificate()` believing Envoy's header from the proxy
 *   at 10.0.0.0/8 alone, before anything reads a certificate;
 * - the token endpoint, `POST /oauth/token`, through `tokenEndpoint()`,
 *   minting an opaque token kept in memory with its `cnf` claim;
 * - `GET` and `POST /partner/orders` behind `partners.requests()`, and
 *   `POST /partner/payments` behind `partners.requests({ components:
 *   ["idempotency-key"] })`, each answering who called.
 *
 * Partners address `https://api.example.test`; the requests reach the
 * router at its internal URL, as they would behind a proxy. The clients
 * live in a `Map` the examples change between calls (a new revision each
 * time), as a registry would.
 */
import type { BunRequest } from "@bunnery/common";
import type {
  PartnerClient,
  PartnerToken,
  PartnerVerification,
  PartnerVerificationOptions,
} from "@bunnery/security/partners";
import { BunRouter } from "@bunnery/common";
import { forwardedClientCertificate } from "@bunnery/common/mtls";
import { partnerOf, partnerVerification } from "@bunnery/security/partners";
import {
  createClientAssertion,
  createDpopProof,
  signRequest,
} from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";

/** What partners address and sign. */
export const ORIGIN = "https://api.example.test";
/** The token endpoint's URL, as partners call it. */
export const TOKEN_URL = `${ORIGIN}/oauth/token`;
/** The proxy in front of the gateway: the only peer whose headers count. */
export const PROXY = "10.0.0.4";
/** The partner's own address, as the proxy forwards it. */
export const PARTNER_IP = "203.0.113.9";

/** The gateway: its router, its verification and its clients. */
export interface Gateway {
  /** The router the calls reach. */
  readonly app: BunRouter;
  /** The verification behind it. */
  readonly partners: PartnerVerification;
  /** The clients by id; replace one with a higher `revision` to change it. */
  readonly clients: Map<string, PartnerClient>;
}

/**
 * A gateway over `clients`: a list, or a lookup by id such as a
 * `partnerRegistry()`'s `clients` (then `Gateway.clients` stays empty).
 * `recording` passes `record` and `security` to `partnerVerification()`.
 */
export function gateway(
  clients:
    | readonly PartnerClient[]
    | ((id: string) => Promise<PartnerClient | undefined>),
  recording: Pick<PartnerVerificationOptions, "record" | "security"> = {},
): Gateway {
  const byId = new Map(
    typeof clients === "function"
      ? []
      : clients.map((client) => [client.id, client]),
  );
  const tokens = new Map<string, PartnerToken>();
  const partners = partnerVerification({
    clients: typeof clients === "function" ? clients : (id) => byId.get(id),
    token: (req: BunRequest) => {
      const header = req.getHeader("authorization") ?? "";
      const match = /^(?:Bearer|DPoP) (\S+)$/.exec(header);
      return match === null ? undefined : tokens.get(match[1]);
    },
    publicOrigin: ORIGIN,
    tokenEndpoint: TOKEN_URL,
    proxies: ["10.0.0.0/8"],
    replay: memoryReplayStore(),
    floor: "always",
    ...recording,
  });
  const app = new BunRouter();
  app.use(
    forwardedClientCertificate({ from: "envoy", proxies: ["10.0.0.0/8"] }),
  );
  app.post(
    "/oauth/token",
    partners.tokenEndpoint(({ client, confirmation, tokenType }) => {
      const token = crypto.randomUUID();
      tokens.set(token, {
        clientId: client.id,
        confirmation,
        issuedAt: Date.now(),
      });
      return { access_token: token, token_type: tokenType, expires_in: 600 };
    }),
  );
  const who = (req: BunRequest) => {
    const partner = partnerOf(req);
    return {
      client: partner?.client.id,
      keyId: partner?.keyId ?? null,
      binding: partner?.binding,
    };
  };
  app.use(
    "/partner/payments",
    partners.requests({ components: ["idempotency-key"] }),
  );
  app.post("/partner/payments", (req, res) => res.status(201).json(who(req)));
  app.use("/partner/orders", partners.requests());
  app.get("/partner/orders", (req, res) => res.json(who(req)));
  app.post("/partner/orders", (req, res) =>
    res.status(201).json({ ...who(req), order: req.body }),
  );
  return { app, partners, clients: byId };
}

/** Envoy's `x-forwarded-client-cert` for a PEM certificate. */
export const xfcc = (pem: string) => `Cert="${encodeURIComponent(pem)}"`;

/** How a call reaches the gateway: through the proxy, with a certificate or not. */
export interface Via {
  /** The certificate the proxy verified, as PEM. Default: none. */
  readonly certificate?: string;
  /** The socket peer. Default: the proxy. */
  readonly peer?: string;
  /** The partner's address, as the proxy forwards it. Default: {@link PARTNER_IP}. */
  readonly address?: string;
}

/** Delivers `request` (addressed to the public URL) to the gateway's internal URL, through the proxy. */
export function deliver(
  { app }: Gateway,
  request: Request,
  body: string | undefined,
  via: Via = {},
): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.set("x-forwarded-for", via.address ?? PARTNER_IP);
  if (via.certificate !== undefined)
    headers.set("x-forwarded-client-cert", xfcc(via.certificate));
  return app.fetch(
    new Request(`http://gateway.internal:8080${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body,
    }),
    { remoteAddress: via.peer ?? PROXY },
  );
}

/** How a client authenticates at the token endpoint. */
export type Credentials =
  | {
      /** A secret the server issued. */
      readonly secret: string;
    }
  | {
      /** The private key behind a registered public key. */
      readonly assertionKey: CryptoKey;
      /** Its key id. */
      readonly keyId: string;
    }
  | {
      /** A registered certificate alone. */
      readonly certificate: true;
    };

/** Asks for a token as `clientId`: the answer's status and body. */
export async function token(
  g: Gateway,
  clientId: string,
  credentials: Credentials,
  options: Via & {
    /** The DPoP key, for a client whose tokens are DPoP-bound. */
    readonly dpop?: CryptoKeyPair;
  } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const form = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
  });
  if ("secret" in credentials) form.set("client_secret", credentials.secret);
  if ("assertionKey" in credentials) {
    form.set(
      "client_assertion_type",
      "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
    );
    form.set(
      "client_assertion",
      await createClientAssertion({
        key: credentials.assertionKey,
        clientId,
        audience: TOKEN_URL,
        keyId: credentials.keyId,
      }),
    );
  }
  const headers = new Headers({
    "content-type": "application/x-www-form-urlencoded",
  });
  if (options.dpop !== undefined)
    headers.set(
      "dpop",
      await createDpopProof({
        key: options.dpop,
        method: "POST",
        url: TOKEN_URL,
      }),
    );
  const body = form.toString();
  const response = await deliver(
    g,
    new Request(TOKEN_URL, { method: "POST", headers, body }),
    body,
    options,
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

/** How a call is signed. */
export interface Signing {
  /** The algorithm. */
  readonly alg: "ed25519" | "hmac-sha256";
  /** The private key, or the shared secret's bytes. */
  readonly key: CryptoKey | Uint8Array;
  /** Its key id. */
  readonly keyId: string;
  /** Components to cover besides the defaults. */
  readonly components?: readonly string[];
}

/** One API call to `path`. */
export interface Call extends Via {
  /** The access token. */
  readonly token: string;
  /** Default `GET`. */
  readonly method?: string;
  /** Default `/partner/orders`. */
  readonly path?: string;
  /** A JSON body. */
  readonly body?: string;
  /** The body the proxy delivers instead, to show a change on the way. */
  readonly deliveredBody?: string;
  /** More headers. */
  readonly headers?: Record<string, string>;
  /** How to sign it; unsigned without. */
  readonly sign?: Signing;
  /** The DPoP key, for a DPoP-bound token. */
  readonly dpop?: CryptoKeyPair;
}

/** The request a call makes, signed and with its DPoP proof, before it leaves. */
export async function prepare(call: Call): Promise<Request> {
  const url = ORIGIN + (call.path ?? "/partner/orders");
  const method = call.method ?? "GET";
  const headers = new Headers(call.headers);
  headers.set(
    "authorization",
    `${call.dpop === undefined ? "Bearer" : "DPoP"} ${call.token}`,
  );
  if (call.body !== undefined) headers.set("content-type", "application/json");
  if (call.dpop !== undefined)
    headers.set(
      "dpop",
      await createDpopProof({
        key: call.dpop,
        method,
        url,
        accessToken: call.token,
      }),
    );
  const request = new Request(url, { method, headers, body: call.body });
  return call.sign === undefined ? request : signRequest(request, call.sign);
}

/** Makes `call` and delivers it: the status, and the problem's `code` or the body. */
export async function call(
  g: Gateway,
  options: Call,
): Promise<{ status: number; code?: string; body: Record<string, unknown> }> {
  const request = await prepare(options);
  return answer(
    await deliver(g, request, options.deliveredBody ?? options.body, options),
  );
}

/** A response's status, and its problem's `code` or its body. */
export async function answer(
  response: Response,
): Promise<{ status: number; code?: string; body: Record<string, unknown> }> {
  const body = (await response.json()) as Record<string, unknown>;
  return typeof body.code === "string"
    ? { status: response.status, code: body.code, body }
    : { status: response.status, body };
}

/** A fresh Ed25519 key pair and its public JWK, for signing or assertions. */
export async function ed25519(): Promise<{
  pair: CryptoKeyPair;
  jwk: { kty: "OKP"; crv: "Ed25519"; x: string };
}> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const { x } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, jwk: { kty: "OKP", crv: "Ed25519", x: x as string } };
}

/** A fresh P-256 key pair, for DPoP. */
export async function dpopKey(): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
}
