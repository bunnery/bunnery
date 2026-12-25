/**
 * The three ways a partner's client authenticates at the token endpoint,
 * each refusing the others.
 *
 * ```bash
 * bun 23-partners/client-authentication.ts
 * ```
 *
 * - **`client_secret`**: a secret the server made with
 *   `issueClientSecret()`. Only its SHA-256 is kept in the client, and the
 *   secret is shown to the partner once. A wrong secret is
 *   `invalid_client`.
 * - **`private_key_jwt`**: the client signs a short-lived JWT for the token
 *   endpoint (`createClientAssertion()` from `@bunnery/signatures`) with
 *   the key whose public half is registered. A replayed assertion is
 *   refused: its `jti` is accepted once.
 * - **`tls_client_auth`**: the call's client certificate, forwarded by the
 *   proxy (`forwardedClientCertificate()`), is one the client registered
 *   by thumbprint. The same header sent from outside the proxy is not
 *   believed.
 * - A client authenticates with the method its policy names, and no
 *   other, even a valid one. A certificate counts only when nothing else
 *   is presented, so a secret sent with it is judged as a secret.
 * - The token endpoint is the app's (`tokenEndpoint()`): the gateway
 *   helper mints an opaque token. Every client here also signs its calls
 *   (`ed25519`), because the floor (`"always"` here) refuses a client that
 *   neither signs, nor binds its tokens, nor uses a certificate.
 * - The certificates come from `testCa()`, which needs `openssl`.
 */
import process from "node:process";
import type { PartnerClient } from "@bunnery/security/partners";
import { testCa } from "@bunnery/common/mtls/testing";
import { issueClientSecret } from "@bunnery/security/partners";
import { createClientAssertion } from "@bunnery/signatures";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { deliver, ed25519, gateway, token, TOKEN_URL } from "./helpers/gateway";

title("partner client authentication: a secret, a signed JWT, a certificate");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH, and testCa() needs it");
  process.exit(0);
}
const ca = testCa({ name: "Partner CA" });
const certificate = ca.client("acme-reports");
const otherCertificate = ca.client("someone-else");

const signing = await ed25519();
const assertion = await ed25519();
const issued = issueClientSecret();
show("the secret, shown to the partner once", `${issued.secret.slice(0, 6)}…`);
show("what the client keeps", {
  keyId: issued.credential.keyId,
  sha256: `${issued.credential.sha256.slice(0, 12)}…`,
});

/** The parts every client here shares: it signs its calls, binds nothing. */
const base = {
  active: true,
  revision: 1,
  requestSigning: {
    alg: "ed25519",
    keys: [{ keyId: "k1", jwk: signing.jwk }],
  },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
} as const;

const g = gateway([
  {
    ...base,
    id: "acme-orders",
    clientAuth: { method: "client_secret", secrets: [issued.credential] },
  },
  {
    ...base,
    id: "acme-billing",
    clientAuth: {
      method: "private_key_jwt",
      keys: [{ keyId: "a1", jwk: assertion.jwk }],
    },
  },
  {
    ...base,
    id: "acme-reports",
    clientAuth: {
      method: "tls_client_auth",
      thumbprints: [{ keyId: "c1", thumbprint: certificate.thumbprint }],
    },
  },
] satisfies PartnerClient[]);

/* ------------------------------------------------------------------ */
step("client_secret: the issued secret, then a wrong one");
const good = await token(g, "acme-orders", { secret: issued.secret });
show("answer", { status: good.status, token_type: good.body.token_type });
checkEqual("a token", good.status, 200);
const wrong = await token(g, "acme-orders", { secret: "not-the-secret" });
show("answer", wrong);
checkEqual(
  "a wrong secret is invalid_client",
  [wrong.status, wrong.body.error],
  [401, "invalid_client"],
);

/* ------------------------------------------------------------------ */
step("private_key_jwt: a signed assertion, then the same one again");
const jwt = await createClientAssertion({
  key: assertion.pair.privateKey,
  clientId: "acme-billing",
  audience: TOKEN_URL,
  keyId: "a1",
});
/** Posts `jwt` as acme-billing's assertion. */
const withAssertion = async (value: string) => {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "acme-billing",
    client_assertion_type:
      "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
    client_assertion: value,
  }).toString();
  const response = await deliver(
    g,
    new Request(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    }),
    body,
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
};
const first = await withAssertion(jwt);
checkEqual("a token", first.status, 200);
const replayed = await withAssertion(jwt);
show("the same assertion again", replayed.body);
checkEqual(
  "refused: its jti was used",
  [replayed.status, replayed.body.error],
  [401, "invalid_client"],
);
check(
  "the description says why",
  String(replayed.body.error_description).includes("already used"),
);
const forged = await token(g, "acme-billing", {
  assertionKey: (await ed25519()).pair.privateKey,
  keyId: "a1",
});
checkEqual("an assertion signed by another key is refused", forged.status, 401);

/* ------------------------------------------------------------------ */
step(
  "tls_client_auth: the registered certificate, another one, and the header from outside",
);
const viaProxy = await token(
  g,
  "acme-reports",
  { certificate: true },
  { certificate: certificate.cert },
);
checkEqual("a token", viaProxy.status, 200);
const otherCert = await token(
  g,
  "acme-reports",
  { certificate: true },
  { certificate: otherCertificate.cert },
);
checkEqual(
  "another certificate is refused",
  [otherCert.status, otherCert.body.error],
  [401, "invalid_client"],
);
const outside = await token(
  g,
  "acme-reports",
  { certificate: true },
  { certificate: certificate.cert, peer: "198.51.100.7" },
);
show("the proxy's header, sent from outside", outside.body);
checkEqual("not believed", outside.status, 401);

/* ------------------------------------------------------------------ */
step(
  "each client uses its own method: a valid secret does not open acme-reports",
);
const reportsSecret = issueClientSecret();
const mixed = await token(
  g,
  "acme-reports",
  { secret: reportsSecret.secret },
  { certificate: certificate.cert },
);
show("a secret and the certificate together", mixed.body);
checkEqual("refused: a secret is not its method", mixed.status, 401);
check(
  "the description names the method it has",
  String(mixed.body.error_description).includes("client certificate"),
);
const billingBySecret = await token(g, "acme-billing", {
  secret: issued.secret,
});
show("acme-billing with acme-orders' secret", billingBySecret.body);
checkEqual("refused", billingBySecret.status, 401);

ca.cleanup();
summary();
