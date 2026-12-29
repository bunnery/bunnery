/**
 * Partner clients through the control plane's `/partners/*` routes, the
 * ones the security UI's Partners screens call: a client made and changed
 * compare-and-set, its secrets, keys and certificates issued, rotated and
 * revoked, the signature-base tool, and every change in the audit log.
 * Run through the adapter's `fetch()`, with no socket.
 *
 * ```bash
 * bun 20-control/partner-clients.ts
 * ```
 *
 * - **`PUT /partners/clients/:id`** makes a client (`revision: null`, a
 *   `201`) or changes it at the revision read; a stale revision is a `409`
 *   carrying the client as it is now, a client the rules refuse a `422`
 *   with its `issues`. A secret it needs is made by the server and shown
 *   once, in `issued`; no answer after that carries it.
 * - **Credentials rotate**: each `POST …/secrets` (or `…/keys`,
 *   `…/certificates`) ends the live ones of its kind after `overlapDays`,
 *   and a client holds three of a kind at most (a `409`: revoke one first).
 *   `POST …/secrets/:keyId/revoke` removes any credential by key id; the
 *   last of a kind stays (a `422`). A key's id defaults to its RFC 7638
 *   thumbprint, a certificate's to its own thumbprint.
 * - **`POST /partners/signature-base`** answers the RFC 9421 base the
 *   server builds for a request, to compare with the partner's.
 * - **Each client's last call**: `GET /partners/clients` and
 *   `GET /partners/clients/:id` answer `lastUsedAt` on the client, when it
 *   last made a call that verified, read from the `partners.requests`
 *   counter that `analyticsPartnerHook` writes. A token request moves its
 *   credential's `lastUsedAt` but never the client's; a client never seen
 *   has none.
 * - Every change is audited with its reason, and no secret is in the log.
 * - The certificate steps need `openssl` (`testCa()`), and say so when it
 *   is missing.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { testCa } from "@bunnery/common/mtls/testing";
import {
  analyticsPartnerHook,
  createAnalyticsRecorder,
} from "@bunnery/security/analytics";
import { createSecurityApi } from "@bunnery/security/control";
import { partnerRegistry } from "@bunnery/security/partners";
import { memoryStore } from "@bunnery/security/store";
import { jwkThumbprint, signRequest } from "@bunnery/signatures";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("partner clients through the control plane");

const store = memoryStore();
await store.connect();
const registry = partnerRegistry({ store });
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
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);

/** A client as the API answers it, as far as the example reads it. */
interface Client {
  /** Its id. */
  readonly id?: string;
  /** Its revision, for the next change. */
  readonly revision: number;
  /** When it last made a call that verified; absent when not seen. */
  readonly lastUsedAt?: number;
  /** Its client authentication: the secrets as key ids, with each one's last use. */
  readonly clientAuth: {
    readonly secrets?: {
      readonly keyId: string;
      readonly lastUsedAt?: number;
    }[];
  };
  /** Its request signing: the keys as key ids. */
  readonly requestSigning: {
    readonly keys?: {
      readonly keyId: string;
      readonly registeredAt?: number;
    }[];
  };
}

/** What the example reads of the answers. */
interface Answer extends Partial<Client> {
  /** A problem's code. */
  readonly code?: string;
  /** A write's client. */
  readonly client?: Client;
  /** A 409's client as it is now. */
  readonly current?: Client;
  /** The secrets a write made, shown once. */
  readonly issued?: { readonly keyId: string; readonly secret: string }[];
  /** A secret made by `POST …/secrets`. */
  readonly keyId?: string;
  /** Its value, shown once. */
  readonly secret?: string;
  /** A 422's issues. */
  readonly issues?: unknown[];
  /** A list's items. */
  readonly items?: Record<string, unknown>[];
}

/** alice's call: the status and the parsed body. */
async function call(method: string, route: string, body?: unknown) {
  const response = await app.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Answer,
    text,
  };
}

/** A partner's Ed25519 signing key, and its public JWK. */
async function partnerKey() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const { x } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, jwk: { kty: "OKP", crv: "Ed25519", x: x as string } as const };
}

/** Every secret value shown, to look for in later answers and the log. */
const shown: string[] = [];
const first = await partnerKey();

/* ------------------------------------------------------------------ */
step("PUT /partners/clients/:id: made, a secret shown once");

const made = await call("PUT", "/partners/clients/acme-orders", {
  client: {
    partner: "Acme",
    active: true,
    clientAuth: { method: "client_secret" },
    requestSigning: { alg: "ed25519", keys: [{ jwk: first.jwk }] },
    tokenBinding: { mode: "none" },
    ipAllowlist: [],
  },
  revision: null,
  reason: "onboarding Acme",
});
shown.push(...(made.body.issued ?? []).map((issued) => issued.secret));
checkEqual(
  "201, and one client secret issued",
  [made.status, made.body.issued?.length],
  [201, 1],
);
checkEqual(
  "the signing key's id is its RFC 7638 thumbprint",
  made.body.client?.requestSigning.keys?.[0]?.keyId,
  await jwkThumbprint(first.jwk),
);
check(
  "and when it was registered",
  typeof made.body.client?.requestSigning.keys?.[0]?.registeredAt === "number",
  made.body.client,
);
const revision = made.body.client?.revision ?? -1;

const read = await call("GET", "/partners/clients/acme-orders");
check(
  "read back, the secret is a key id only",
  read.status === 200 && !shown.some((secret) => read.text.includes(secret)),
  read.body,
);

/* ------------------------------------------------------------------ */
step("compare-and-set, and the rules");

const changed = await call("PUT", "/partners/clients/acme-orders", {
  client: {
    partner: "Acme Ltd",
    active: true,
    clientAuth: { method: "client_secret" },
    requestSigning: { alg: "ed25519", keys: [{ jwk: first.jwk }] },
    tokenBinding: { mode: "none" },
    ipAllowlist: ["203.0.113.0/24"],
  },
  revision,
  reason: "Acme's office range",
});
checkEqual(
  "a change at the revision read: 200, no new secret (the method is kept)",
  [changed.status, changed.body.issued?.length],
  [200, 0],
);
const stale = await call("PUT", "/partners/clients/acme-orders", {
  client: {
    active: false,
    clientAuth: { method: "client_secret" },
    requestSigning: { alg: "ed25519", keys: [{ jwk: first.jwk }] },
    tokenBinding: { mode: "none" },
    ipAllowlist: [],
  },
  revision,
  reason: "an edit from a stale screen",
});
show("stale", { status: stale.status, code: stale.body.code });
checkEqual(
  "a stale revision: 409 with the client as it is now",
  [stale.status, stale.body.current?.revision],
  [409, changed.body.client?.revision],
);
const refused = await call("PUT", "/partners/clients/beta", {
  client: {
    active: true,
    clientAuth: { method: "client_secret" },
    requestSigning: { alg: "off" },
    tokenBinding: { mode: "dpop" },
    ipAllowlist: ["not-an-address"],
  },
  revision: null,
  reason: "a client the rules refuse",
});
show("issues", refused.body.issues);
checkEqual(
  "a client the rules refuse: 422 with its issues",
  [refused.status, (refused.body.issues?.length ?? 0) > 0],
  [422, true],
);

/* ------------------------------------------------------------------ */
step("secrets rotate: three of a kind at most, the last one stays");

const clientSecrets = async () =>
  (await call("GET", "/partners/clients/acme-orders")).body.clientAuth
    ?.secrets ?? [];
const original = (await clientSecrets())[0]?.keyId ?? "";
for (const overlapDays of [1, 7]) {
  const issued = await call("POST", "/partners/clients/acme-orders/secrets", {
    use: "client",
    overlapDays,
    reason: "rotating Acme's client secret",
  });
  if (issued.body.secret !== undefined) shown.push(issued.body.secret);
  checkEqual(
    `a new client secret, the live ones ending in ${overlapDays} day(s)`,
    [issued.status, typeof issued.body.secret],
    [201, "string"],
  );
}
const full = await call("POST", "/partners/clients/acme-orders/secrets", {
  use: "client",
  reason: "a fourth",
});
checkEqual("a fourth: 409, revoke one first", full.status, 409);
for (const secret of (await clientSecrets()).slice(0, 2)) {
  const revoked = await call(
    "POST",
    `/partners/clients/acme-orders/secrets/${secret.keyId}/revoke`,
    { reason: "retired" },
  );
  checkEqual(
    `revoked ${secret.keyId === original ? "the first" : "one"}`,
    revoked.status,
    200,
  );
}
const last = (await clientSecrets())[0]?.keyId ?? "";
const kept = await call(
  "POST",
  `/partners/clients/acme-orders/secrets/${last}/revoke`,
  { reason: "the last one" },
);
checkEqual("the last client secret stays: 422", kept.status, 422);

/* ------------------------------------------------------------------ */
step("keys: a second signing key, as PEM");

const pem = generateKeyPairSync("ed25519")
  .publicKey.export({ format: "pem", type: "spki" })
  .toString();
const byPem = await call("POST", "/partners/clients/acme-orders/keys", {
  use: "signing",
  pem,
  reason: "Acme's next key",
});
checkEqual(
  "registered, and the first key now ends (two keys)",
  [byPem.status, byPem.body.requestSigning?.keys?.length],
  [201, 2],
);

/* ------------------------------------------------------------------ */
step("the signature-base tool");

const url = "https://api.example.test/partner/orders?status=open";
const signed = await signRequest(new Request(url), {
  alg: "ed25519",
  key: first.pair.privateKey,
  keyId: await jwkThumbprint(first.jwk),
});
const base = (await call("POST", "/partners/signature-base", {
  method: "GET",
  url,
  headers: Object.fromEntries(signed.headers),
})) as { status: number; body: { ok?: boolean; base?: string } };
show("the base", base.body.base);
checkEqual(
  "ok, the base names @method and @target-uri",
  [
    base.body.ok,
    base.body.base?.includes('"@method": GET'),
    base.body.base?.includes('"@target-uri": '),
  ],
  [true, true, true],
);

/* ------------------------------------------------------------------ */
step("a client certificate, its thumbprint previewed first");

if (Bun.which("openssl") === null) {
  console.log(
    "skipped: the certificate steps need the openssl command on PATH",
  );
} else {
  const ca = testCa();
  try {
    const leaf = ca.client("acme-orders");
    const preview = (await call("POST", "/partners/certificates/thumbprint", {
      pem: leaf.cert,
    })) as { status: number; body: { thumbprint?: string; subject?: string } };
    show("preview", preview.body);
    checkEqual(
      "the thumbprint, storing nothing",
      [preview.status, preview.body.thumbprint],
      [200, leaf.thumbprint],
    );
    const tls = await call("PUT", "/partners/clients/acme-mtls", {
      client: {
        active: true,
        clientAuth: {
          method: "tls_client_auth",
          thumbprints: [{ thumbprint: leaf.thumbprint }],
        },
        requestSigning: { alg: "off" },
        tokenBinding: { mode: "certificate" },
        ipAllowlist: [],
      },
      revision: null,
      reason: "Acme over mTLS",
    });
    checkEqual(
      "a certificate client: 201, no secret",
      [tls.status, tls.body.issued?.length],
      [201, 0],
    );
    const next = ca.client("acme-orders-2027");
    const registered = await call(
      "POST",
      "/partners/clients/acme-mtls/certificates",
      { pem: next.cert, overlapDays: 30, reason: "Acme's renewed certificate" },
    );
    checkEqual("the renewed certificate registered", registered.status, 201);
  } finally {
    ca.cleanup();
  }
}

/* ------------------------------------------------------------------ */
step("each client's last call: a token request does not count");

// The gateway's partnerVerification({ record }) feeds these counters; here
// the hook is called directly with a call and, later, a token request.
const recorder = createAnalyticsRecorder({ service: "api" });
const record = analyticsPartnerHook({ recorder });
const minute = (at: number) => at - (at % 60_000);
const calledAt = Date.now() - 10 * 60_000;
const tokenAt = Date.now() - 60_000;
const request = {
  type: "partner.request",
  client: "acme-orders",
  address: "203.0.113.7",
  addressKey: "203.0.113.7",
  method: "POST",
} as const;
record({
  ...request,
  at: calledAt,
  endpoint: "requests",
  keyId: await jwkThumbprint(first.jwk),
  path: "/partner/orders",
});
record({
  ...request,
  at: tokenAt,
  endpoint: "token",
  keyId: last,
  path: "/oauth/token",
});
await store.addCounters!(recorder.flush({ all: true }));
await call("PUT", "/partners/clients/example-reports", {
  client: {
    active: true,
    clientAuth: { method: "client_secret" },
    requestSigning: { alg: "off" },
    tokenBinding: { mode: "none" },
    ipAllowlist: [],
  },
  revision: null,
  reason: "a client that has not called yet",
});
const used = (await call("GET", "/partners/clients/acme-orders")).body;
show("last call", used.lastUsedAt && new Date(used.lastUsedAt).toISOString());
checkEqual(
  "the client's lastUsedAt is its call, not the later token request",
  used.lastUsedAt,
  minute(calledAt),
);
checkEqual(
  "the client secret that fetched the token says so on its own lastUsedAt",
  used.clientAuth?.secrets?.find((secret) => secret.keyId === last)?.lastUsedAt,
  minute(tokenAt),
);
const page = (await call("GET", "/partners/clients")).body.items ?? [];
const listed = page.map((client) => [client.id, client.lastUsedAt]);
checkEqual(
  "the list answers the same, and a client never seen has none",
  listed.filter(([id]) => id !== "acme-mtls"),
  [
    ["acme-orders", minute(calledAt)],
    ["example-reports", undefined],
  ],
);

/* ------------------------------------------------------------------ */
step("GET /partners/clients, then DELETE");

const list = await call("GET", "/partners/clients");
show(
  "clients",
  list.body.items?.map((client) => client.id),
);
const current = (await call("GET", "/partners/clients/acme-orders")).body
  .revision;
const removed = await call(
  "DELETE",
  `/partners/clients/acme-orders?revision=${current}&reason=${encodeURIComponent("Acme offboarded")}`,
);
checkEqual("removed at its revision: 204", removed.status, 204);
checkEqual(
  "and gone",
  (await call("GET", "/partners/clients/acme-orders")).status,
  404,
);

/* ------------------------------------------------------------------ */
step("the audit log: each change with its reason, no secret");

const audit = await call("GET", "/audit?direction=asc&limit=200");
const actions = new Set(
  (audit.body.items as { action: string }[]).map((entry) => entry.action),
);
show(
  "partner actions",
  [...actions].filter((action) => action.startsWith("partner.")),
);
for (const action of [
  "partner.client.put",
  "partner.secret.issue",
  "partner.secret.revoke",
  "partner.key.register",
  "partner.client.remove",
]) {
  check(`audited: ${action}`, actions.has(action), [...actions]);
}
check(
  "no secret value anywhere in the log",
  !shown.some((secret) => audit.text.includes(secret)),
  shown.length,
);

api.close();
await store.close();
summary();
