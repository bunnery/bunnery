/**
 * Signed partner calls (RFC 9421): an Ed25519 key or a shared secret, the
 * body covered by its digest, a route that asks for more, replays, and the
 * floor that refuses a client with nothing but a bearer token.
 *
 * ```bash
 * bun 23-partners/request-signing.ts
 * ```
 *
 * - **`ed25519`**: the partner signs with its private key
 *   (`signRequest()` from `@bunnery/signatures`) and registers the public
 *   JWK. **`hmac-sha256`**: the server makes the secret (32 random bytes)
 *   and both sides hold it. Either way `keyid` names the key, and the
 *   handler reads it from `partnerOf(req)`.
 * - The signature covers `@method` and `@target-uri` (the public URL, even
 *   though the call reaches the gateway at its internal one), and with a
 *   body `content-digest` and `content-type`. A body changed on the way
 *   no longer matches its digest.
 * - `partners.requests({ components: ["idempotency-key"] })` on
 *   `/partner/payments` also requires that header in the signature there,
 *   and refuses a client that does not sign.
 * - A signature's nonce is accepted once.
 * - `requests({ components })` is checked when the app is set up: a header
 *   name not in lower case, `@signature-params`, more than 16 components or
 *   an unknown option is a `ConfigError`, before any call.
 * - `floor: "always"` refuses a client that neither signs, nor binds its
 *   tokens, nor authenticates with a certificate, at the token endpoint
 *   and on every call.
 */
import type { PartnerClient } from "@bunnery/security/partners";
import { issueClientSecret } from "@bunnery/security/partners";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import {
  call,
  deliver,
  ed25519,
  gateway,
  prepare,
  token,
} from "./helpers/gateway";

title("signed partner calls: a key, a shared secret, the body, replays");

const signing = await ed25519();
const shared = crypto.getRandomValues(new Uint8Array(32));
const secrets = {
  orders: issueClientSecret(),
  ledger: issueClientSecret(),
  legacy: issueClientSecret(),
};
const g = gateway([
  {
    id: "acme-orders",
    active: true,
    revision: 1,
    clientAuth: {
      method: "client_secret",
      secrets: [secrets.orders.credential],
    },
    requestSigning: {
      alg: "ed25519",
      keys: [{ keyId: "orders-2026", jwk: signing.jwk }],
    },
    tokenBinding: { mode: "none" },
    ipAllowlist: ["203.0.113.0/24"],
  },
  {
    id: "acme-ledger",
    active: true,
    revision: 1,
    clientAuth: {
      method: "client_secret",
      secrets: [secrets.ledger.credential],
    },
    requestSigning: {
      alg: "hmac-sha256",
      secrets: [{ keyId: "hs_ledger", secret: shared }],
    },
    tokenBinding: { mode: "none" },
    ipAllowlist: [],
  },
  {
    id: "acme-legacy",
    active: true,
    revision: 1,
    clientAuth: {
      method: "client_secret",
      secrets: [secrets.legacy.credential],
    },
    requestSigning: { alg: "off" },
    tokenBinding: { mode: "none" },
    ipAllowlist: [],
  },
] satisfies PartnerClient[]);
const ordersToken = String(
  (await token(g, "acme-orders", { secret: secrets.orders.secret })).body
    .access_token,
);
const ledgerToken = String(
  (await token(g, "acme-ledger", { secret: secrets.ledger.secret })).body
    .access_token,
);
const ed = {
  alg: "ed25519",
  key: signing.pair.privateKey,
  keyId: "orders-2026",
} as const;

/* ------------------------------------------------------------------ */
step("ed25519: a signed GET and a signed POST with its body");
const listed = await call(g, { token: ordersToken, sign: ed });
show("GET /partner/orders", listed.body);
checkEqual(
  "verified, and the key id read back",
  listed.body.keyId,
  "orders-2026",
);
const order = '{"sku":"tea-1","quantity":3}';
const signed = await prepare({
  token: ordersToken,
  method: "POST",
  body: order,
  sign: ed,
});
show("what the partner sent", {
  "signature-input": signed.headers.get("signature-input"),
  "content-digest": signed.headers.get("content-digest"),
});
const created = await deliver(g, signed, order);
checkEqual("the order is created", created.status, 201);

/* ------------------------------------------------------------------ */
step("the same body changed on the way, a missing signature, a replay");
const tampered = await call(g, {
  token: ordersToken,
  method: "POST",
  body: order,
  deliveredBody: '{"sku":"tea-1","quantity":300}',
  sign: ed,
});
show("a body changed after signing", tampered.body.detail);
checkEqual("refused: the digest", tampered.code, "signature-digest");
checkEqual(
  "an unsigned call: refused",
  (await call(g, { token: ordersToken })).code,
  "signature-missing",
);
const replayed = await deliver(g, signed, order);
checkEqual(
  "the first signed POST sent again: refused",
  ((await replayed.json()) as { code: string }).code,
  "signature-replay",
);

/* ------------------------------------------------------------------ */
step("hmac-sha256: a secret the server made, held by both sides");
const ledger = await call(g, {
  token: ledgerToken,
  sign: { alg: "hmac-sha256", key: shared, keyId: "hs_ledger" },
});
checkEqual("verified", [ledger.status, ledger.body.keyId], [200, "hs_ledger"]);
const guessed = await call(g, {
  token: ledgerToken,
  sign: {
    alg: "hmac-sha256",
    key: crypto.getRandomValues(new Uint8Array(32)),
    keyId: "hs_ledger",
  },
});
checkEqual(
  "another secret under the same key id: refused",
  guessed.code,
  "signature-invalid",
);

/* ------------------------------------------------------------------ */
step("/partner/payments requires idempotency-key in the signature");
const payment = {
  token: ordersToken,
  method: "POST",
  path: "/partner/payments",
  body: "{}",
};
const short = await call(g, {
  ...payment,
  headers: { "idempotency-key": "pay-1" },
  sign: ed,
});
show("signed without it", short.body.detail);
checkEqual("refused there", short.code, "signature-components");
const covered = await call(g, {
  ...payment,
  headers: { "idempotency-key": "pay-2" },
  sign: { ...ed, components: ["idempotency-key"] },
});
checkEqual("signed with it: created", covered.status, 201);
const elsewhere = await call(g, {
  token: ordersToken,
  method: "POST",
  body: "{}",
  headers: { "idempotency-key": "pay-3" },
  sign: ed,
});
checkEqual(
  "the short signature still passes on /partner/orders",
  elsewhere.status,
  201,
);

/* ------------------------------------------------------------------ */
step("the floor: acme-legacy has a bearer token and nothing else");
const legacy = await token(g, "acme-legacy", { secret: secrets.legacy.secret });
show("token endpoint", legacy.body);
checkEqual(
  "no token",
  [legacy.status, legacy.body.error],
  [401, "invalid_client"],
);
check("acme-orders, which signs, got one", ordersToken.length > 0);

/* ------------------------------------------------------------------ */
step("what requests({ components }) refuses when the app is set up");
for (const [label, options] of [
  ["a header name not in lower case", { components: ["X-Request-Id"] }],
  ["@signature-params", { components: ["@signature-params"] }],
  [
    "more than 16 components",
    { components: Array.from({ length: 17 }, (_, i) => `x-h${i}`) },
  ],
  // The types refuse this one too; a plain-JavaScript caller is refused here.
  ["an unknown option", { component: ["x-request-id"] }],
] as const) {
  await checkRejects(
    label,
    () =>
      g.partners.requests(options as Parameters<typeof g.partners.requests>[0]),
    { name: "ConfigError", message: /^partnerVerification\(\)\.requests\(\):/ },
  );
}

summary();
