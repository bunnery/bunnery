/**
 * The security demo's partner (`security.ts`): a partner's OAuth client
 * calling the `partner-api` service, so the security UI's partner screens
 * and the partner alerts have something to show.
 *
 * - **The registry** is the control plane's (`partnerRegistry` over the
 *   demo's store, passed to `createSecurityApi` as `partners`), seeded
 *   through the control plane itself: the gateway's settings (an approval
 *   under two-person approvals) and one client, `acme-orders` of the
 *   partner `acme`, which authenticates with a secret the control plane
 *   issued and signs its calls with Ed25519.
 * - **The gateway** on the `partner-api` instance: the token endpoint and
 *   `/partner/orders` behind `partnerVerification()` over that registry,
 *   recording into the instance's analytics (`analyticsPartnerHook`), so
 *   the agent reports the partner counters and events with the rest.
 * - **The partner** each tick: a token when it has none, a signed `GET`
 *   and a signed `POST`; now and then an unsigned call, a call signed by a
 *   key it never registered, and a call from an address it has not used,
 *   so the refusals and the new-address alert appear.
 */
import type { BunHttpAdapter, BunRequest } from "@bunnery/common";
import type { Security } from "@bunnery/security";
import type { AnalyticsRecorder, EventRing } from "@bunnery/security/analytics";
import type { PartnerRegistry, PartnerToken } from "@bunnery/security/partners";
import {
  analyticsPartnerHook,
  createRedactor,
} from "@bunnery/security/analytics";
import { partnerVerification } from "@bunnery/security/partners";
import { signRequest } from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";

/** What the partner addresses and signs. */
export const PARTNER_ORIGIN = "https://partner-api.playground.test";
/** The demo partner's client id. */
export const PARTNER_CLIENT = "acme-orders";
/** The partner's usual address; the new-address runs use 192.0.2.241–250. */
const PARTNER_ADDRESS = "192.0.2.240";

/** A control-plane answer. */
interface Answer {
  /** The status. */
  readonly status: number;
  /** The JSON body. */
  readonly body: Record<string, unknown>;
}

/** What the seed needs from `security.ts`. */
export interface PartnerSeedHooks {
  /** A control-plane call as the seed's operator. */
  readonly call: (
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<Answer>;
  /** Fails the seed on an answer it did not expect. */
  readonly expect: (
    answer: Answer,
    statuses: readonly number[],
    what: string,
  ) => Answer;
  /** Approves a held change as the seed's reviewer. */
  readonly approve: (answer: Answer, what: string) => Promise<void>;
}

/** The partner's side: what it holds once seeded. */
export interface DemoPartner {
  /** The secret the control plane issued, shown once to the partner. */
  readonly secret: string;
  /** Its signing key pair. */
  readonly signing: CryptoKeyPair;
  /** A key pair it never registered, for the refused calls. */
  readonly stranger: CryptoKeyPair;
  /** Its current access token. */
  token: string | undefined;
}

/** Ed25519 key pair. */
const ed25519 = async () =>
  (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;

/** Seeds the gateway's settings and the partner's client through the control plane. */
export async function seedPartner(
  hooks: PartnerSeedHooks,
): Promise<DemoPartner> {
  const settings = hooks.expect(
    await hooks.call("PUT", "/partners/settings", {
      settings: {
        publicOrigin: PARTNER_ORIGIN,
        tokenEndpoint: `${PARTNER_ORIGIN}/oauth/token`,
        floor: "always",
      },
      revision: null,
      reason: "the playground's seed",
    }),
    [200, 202],
    "the partner settings",
  );
  if (settings.status === 202)
    await hooks.approve(settings, "the partner settings");
  const signing = await ed25519();
  const { x } = await crypto.subtle.exportKey("jwk", signing.publicKey);
  const made = hooks.expect(
    await hooks.call("PUT", `/partners/clients/${PARTNER_CLIENT}`, {
      client: {
        partner: "acme",
        active: true,
        clientAuth: { method: "client_secret" },
        requestSigning: {
          alg: "ed25519",
          keys: [
            { keyId: "acme-2026", jwk: { kty: "OKP", crv: "Ed25519", x } },
          ],
        },
        tokenBinding: { mode: "none" },
        ipAllowlist: ["192.0.2.240/28"],
      },
      revision: null,
      reason: "the playground's seed",
    }),
    [201],
    "the partner client",
  );
  const issued = (made.body.issued as { secret: string; use: string }[]).find(
    (entry) => entry.use === "client",
  );
  if (issued === undefined)
    throw new Error("the security demo's seed: no client secret was issued");
  return {
    secret: issued.secret,
    signing,
    stranger: await ed25519(),
    token: undefined,
  };
}

/** What the gateway records into. */
export interface PartnerGatewayOptions {
  /** The control plane's registry. */
  readonly registry: PartnerRegistry;
  /** The instance's engine: the addresses are remembered in its store. */
  readonly security: Security<BunRequest>;
  /** The instance's recorder. */
  readonly recorder: AnalyticsRecorder;
  /** The instance's event ring. */
  readonly ring: EventRing;
}

/** Mounts the token endpoint and `/partner/orders` on `app`, the `partner-api` instance. */
export async function mountPartnerGateway(
  app: BunHttpAdapter,
  options: PartnerGatewayOptions,
): Promise<void> {
  const tokens = new Map<string, PartnerToken>();
  const partners = partnerVerification({
    ...(await options.registry.settings()),
    publicOrigin: PARTNER_ORIGIN,
    clients: options.registry.clients,
    token: (req) => {
      const match = /^Bearer (\S+)$/.exec(req.getHeader("authorization") ?? "");
      return match === null ? undefined : tokens.get(match[1]);
    },
    replay: memoryReplayStore(),
    record: analyticsPartnerHook({
      recorder: options.recorder,
      ring: options.ring,
      redactor: createRedactor(),
    }),
    security: options.security,
  });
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
  app.use("/partner", partners.requests());
  app.get("/partner/orders", (_req, res) => res.json({ orders: [] }));
  app.post("/partner/orders", (req, res) =>
    res.status(201).json({ order: req.body }),
  );
}

/** What one partner call did. */
interface Sent {
  /** Requests sent. */
  readonly requests: number;
  /** Requests refused. */
  readonly refused: number;
}

/** One tick of the partner's calls to `app`; `t` is the loop's tick. */
export async function partnerTick(
  app: BunHttpAdapter,
  partner: DemoPartner,
  t: number,
): Promise<Sent> {
  let requests = 0;
  let refused = 0;
  /** Sends `request` from `from`, counting it. */
  const deliver = async (
    request: Request,
    body: string | undefined,
    from: string,
  ) => {
    const url = new URL(request.url);
    const response = await app.fetch(`${url.pathname}${url.search}`, {
      method: request.method,
      headers: request.headers,
      body,
      remoteAddress: from,
    });
    requests += 1;
    if (response.status >= 400) refused += 1;
    return response;
  };
  if (partner.token === undefined || t % 20 === 0) {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: PARTNER_CLIENT,
      client_secret: partner.secret,
    }).toString();
    const response = await deliver(
      new Request(`${PARTNER_ORIGIN}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      }),
      body,
      PARTNER_ADDRESS,
    );
    // A refused token request leaves the partner without one, for the next tick.
    partner.token = response.ok
      ? ((await response.json()) as { access_token?: string }).access_token
      : undefined;
  }
  /** A call to `/partner/orders`, signed by `key` unless it is undefined. */
  const orders = async (
    method: "GET" | "POST",
    key: CryptoKeyPair | undefined,
    from: string,
  ) => {
    const body =
      method === "POST"
        ? JSON.stringify({ sku: `tea-${t % 9}`, quantity: 1 + (t % 4) })
        : undefined;
    const headers = new Headers({
      authorization: `Bearer ${partner.token ?? "none"}`,
    });
    if (body !== undefined) headers.set("content-type", "application/json");
    let request = new Request(`${PARTNER_ORIGIN}/partner/orders`, {
      method,
      headers,
      body,
    });
    if (key !== undefined)
      request = await signRequest(request, {
        alg: "ed25519",
        key: key.privateKey,
        keyId: "acme-2026",
      });
    await deliver(request, body, from);
  };
  await orders("GET", partner.signing, PARTNER_ADDRESS);
  await orders("POST", partner.signing, PARTNER_ADDRESS);
  // A deploy of the partner's that forgot to sign.
  if (t % 4 === 0) await orders("GET", undefined, PARTNER_ADDRESS);
  // A key the partner never registered.
  if (t % 7 === 0) await orders("GET", partner.stranger, PARTNER_ADDRESS);
  // A new address inside its allowlist, then one outside it.
  if (t % 15 === 0)
    await orders("GET", partner.signing, `192.0.2.${241 + ((t / 15) % 10)}`);
  if (t % 25 === 0) await orders("GET", partner.signing, "192.0.2.230");
  return { requests, refused };
}
