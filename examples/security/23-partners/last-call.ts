/**
 * A partner client's last call, end to end: the gateway's
 * `partnerVerification({ record: analyticsPartnerHook({ recorder }) })`
 * counting real signed and unsigned calls, the counters stored, and the
 * control plane's `GET /partners/clients` answering each client's
 * `lastUsedAt`. Then the coarser tiers, on calls made days ago. Each step is
 * asserted.
 *
 * ```bash
 * bun 23-partners/last-call.ts
 * ```
 *
 * - **A verified call is counted** in `partners.requests { client, key,
 *   endpoint }`: a signed one under the key id that matched, an unsigned
 *   one (a client that does not sign, its token DPoP-bound) under `(none)`. Both move the
 *   client's `lastUsedAt`, to the minute.
 * - **A token request** is counted with `endpoint: "token"`: it moves the
 *   client secret's own `lastUsedAt`, never the client's, so a client that
 *   only fetched a token has none (the negative control).
 * - **The tiers**: to the minute for the last 6 hours, the hour for 14
 *   days and the day for 90, as the store rolls the counters up. A call 3
 *   days old is read once it is in the hour tier, one 30 days old once it
 *   is in the day tier, and one 100 days old not at all. A finer tier's
 *   answer stands over a coarser one's.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import {
  analyticsPartnerHook,
  createAnalyticsRecorder,
} from "@bunnery/security/analytics";
import { createSecurityApi } from "@bunnery/security/control";
import { partnerRegistry } from "@bunnery/security/partners";
import { memoryStore } from "@bunnery/security/store";
import { jwkThumbprint } from "@bunnery/signatures";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { call, dpopKey, ed25519, gateway, token } from "./helpers/gateway";

title("a partner client's last call: from the gateway to the control plane");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const minuteOf = (at: number) => at - (at % MINUTE);

const store = memoryStore();
await store.connect();
const registry = partnerRegistry({ store, logger: () => {} });
const api = createSecurityApi({
  store,
  partners: registry,
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { apiKeys: false, users: false },
  logger: () => {},
});
const admin = new BunHttpAdapter(0, { logger: () => {} });
admin.use(api.basePath, api.router);

/** A client as the API answers it, as far as the example reads it. */
interface Client {
  /** Its id. */
  readonly id: string;
  /** When it last made a call that verified; absent when not seen. */
  readonly lastUsedAt?: number;
  /** Its client secrets, as key ids with each one's last use. */
  readonly clientAuth: {
    readonly secrets?: {
      readonly keyId: string;
      readonly lastUsedAt?: number;
    }[];
  };
}

/** alice's call to the control plane: the parsed body. */
async function control(method: string, route: string, body?: unknown) {
  const response = await admin.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (await response.json()) as {
    items?: Client[];
    client?: Client;
    issued?: { keyId: string; secret: string }[];
  };
}

/** Makes client `id` through the control plane; its issued client secret. */
async function makeClient(
  id: string,
  requestSigning: Record<string, unknown>,
  tokenBinding: Record<string, unknown> = { mode: "none" },
): Promise<string> {
  const made = await control("PUT", `/partners/clients/${id}`, {
    client: {
      partner: "Acme",
      active: true,
      clientAuth: { method: "client_secret" },
      requestSigning,
      tokenBinding,
      ipAllowlist: [],
    },
    revision: null,
    reason: "onboarding a partner",
  });
  return made.issued![0].secret;
}

/** Each client's `lastUsedAt`, as `GET /partners/clients` answers it. */
async function lastCalls(): Promise<Record<string, number | undefined>> {
  const page = (await control("GET", "/partners/clients")).items ?? [];
  return Object.fromEntries(
    page.map((client) => [client.id, client.lastUsedAt]),
  );
}

const signing = await ed25519();
const signingKeyId = await jwkThumbprint(signing.jwk);
const ordersSecret = await makeClient("acme-orders", {
  alg: "ed25519",
  keys: [{ jwk: signing.jwk }],
});
// These two do not sign their calls: their tokens are DPoP-bound instead.
const reportsSecret = await makeClient(
  "acme-reports",
  { alg: "off" },
  { mode: "dpop" },
);
const tokensSecret = await makeClient(
  "acme-tokens",
  { alg: "off" },
  { mode: "dpop" },
);
const proof = await dpopKey();

/* ------------------------------------------------------------------ */
step("the gateway counts real calls through analyticsPartnerHook");

const recorder = createAnalyticsRecorder({ service: "api" });
const g = gateway(registry.clients, {
  record: analyticsPartnerHook({ recorder }),
});

const ordersToken = String(
  (await token(g, "acme-orders", { secret: ordersSecret })).body.access_token,
);
const signed = await call(g, {
  token: ordersToken,
  sign: { alg: "ed25519", key: signing.pair.privateKey, keyId: signingKeyId },
});
checkEqual("a signed call verified", signed.status, 200);

const reportsToken = String(
  (await token(g, "acme-reports", { secret: reportsSecret }, { dpop: proof }))
    .body.access_token,
);
const unsigned = await call(g, { token: reportsToken, dpop: proof });
checkEqual(
  "an unsigned call from a client that does not sign",
  unsigned.status,
  200,
);

checkEqual(
  "a client that only fetched a token",
  (await token(g, "acme-tokens", { secret: tokensSecret }, { dpop: proof }))
    .status,
  200,
);
const calledAt = Date.now();

const rows = recorder.flush({ all: true });
const counted = rows
  .filter((row) => row.metric === "partners.requests")
  .map((row) => [row.dims?.client, row.dims?.key, row.dims?.endpoint])
  .sort();
show("partners.requests", counted);
check(
  "the signed call under its key id, the unsigned one under (none)",
  counted.some(
    ([client, key, endpoint]) =>
      client === "acme-orders" &&
      key === signingKeyId &&
      endpoint === "requests",
  ) &&
    counted.some(
      ([client, key, endpoint]) =>
        client === "acme-reports" &&
        key === "(none)" &&
        endpoint === "requests",
    ),
  counted,
);
await store.addCounters!(rows);

/* ------------------------------------------------------------------ */
step("GET /partners/clients: each client's last call");

const seen = await lastCalls();
show("lastUsedAt", seen);
checkEqual(
  "acme-orders: its signed call, to the minute",
  seen["acme-orders"],
  minuteOf(calledAt),
);
checkEqual(
  "acme-reports: its unsigned call",
  seen["acme-reports"],
  minuteOf(calledAt),
);
// Negative control: a token request is not a call.
checkEqual(
  "control: acme-tokens only fetched a token, so none",
  seen["acme-tokens"],
  undefined,
);
const tokensClient = (await control(
  "GET",
  "/partners/clients/acme-tokens",
)) as unknown as Client;
check(
  "…while its client secret says when it was used",
  tokensClient?.clientAuth.secrets?.[0]?.lastUsedAt === minuteOf(calledAt),
  tokensClient?.clientAuth,
);

/* ------------------------------------------------------------------ */
step("the hour tier: a call 3 days old");

const hook = analyticsPartnerHook({ recorder });
/** Records a verified call of `client` at `at`, as the gateway would have. */
function pastCall(client: string, at: number): void {
  hook({
    type: "partner.request",
    client,
    address: "203.0.113.9",
    addressKey: "203.0.113.9",
    method: "GET",
    path: "/partner/orders",
    endpoint: "requests",
    at,
  });
}
await makeClient("acme-archive", { alg: "off" });
const threeDaysAgo = Date.now() - 3 * DAY - 90 * MINUTE;
pastCall("acme-archive", threeDaysAgo);
await store.addCounters!(recorder.flush({ all: true }));
checkEqual(
  "a minute row past 6 hours is not read",
  (await lastCalls())["acme-archive"],
  undefined,
);
await store.rollup!("minute", "hour", Date.now());
checkEqual(
  "rolled into the hour tier: read at the start of its hour",
  (await lastCalls())["acme-archive"],
  threeDaysAgo - (threeDaysAgo % HOUR),
);
checkEqual(
  "acme-orders' recent call still reads to the minute",
  (await lastCalls())["acme-orders"],
  minuteOf(calledAt),
);

/* ------------------------------------------------------------------ */
step("a finer tier's answer stands over a coarser one's");

const recent = Date.now() - 10 * MINUTE;
pastCall("acme-archive", recent);
await store.addCounters!(recorder.flush({ all: true }));
checkEqual(
  "the recent call, to the minute",
  (await lastCalls())["acme-archive"],
  minuteOf(recent),
);

/* ------------------------------------------------------------------ */
step("the day tier: 30 days old, and 100 days old not at all");

await makeClient("acme-legacy", { alg: "off" });
await makeClient("acme-gone", { alg: "off" });
const thirtyDaysAgo = Date.now() - 30 * DAY - 5 * HOUR;
pastCall("acme-legacy", thirtyDaysAgo);
pastCall("acme-gone", Date.now() - 100 * DAY);
await store.addCounters!(recorder.flush({ all: true }));
await store.rollup!("minute", "hour", Date.now());
await store.rollup!("hour", "day", Date.now());
const old = await lastCalls();
checkEqual(
  "30 days old: read at the start of its day",
  old["acme-legacy"],
  thirtyDaysAgo - (thirtyDaysAgo % DAY),
);
checkEqual("100 days old: not seen in 90 days", old["acme-gone"], undefined);

registry.close();
summary();
