/**
 * What a partner's access token is bound to: nothing, the client
 * certificate, or a DPoP key. A bound token copied off the wire is no use
 * without the certificate or the key.
 *
 * ```bash
 * bun 23-partners/token-binding.ts
 * ```
 *
 * - **`none`**: the token alone. This client also signs its calls, so a
 *   copied token still cannot sign a call.
 * - **`certificate`** (RFC 8705): the token endpoint puts the
 *   certificate's thumbprint in the token's `cnf.x5t#S256`, and every call
 *   must come with that certificate. It needs `tls_client_auth`.
 * - **`dpop`** (RFC 9449): the client proves a key at the token endpoint,
 *   the token carries its thumbprint (`cnf.jkt`), and every call sends
 *   `Authorization: DPoP <token>` with a fresh proof for its method and
 *   URL, made with that key. A proof is accepted once.
 * - The gateway helper keeps the `confirmation` the token endpoint hands
 *   it as the token's `cnf`, as a real token signer would.
 * - The certificates come from `testCa()`, which needs `openssl`.
 */
import process from "node:process";
import type { PartnerClient } from "@bunnery/security/partners";
import { testCa } from "@bunnery/common/mtls/testing";
import { issueClientSecret } from "@bunnery/security/partners";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import {
  call,
  deliver,
  dpopKey,
  ed25519,
  gateway,
  prepare,
  token,
} from "./helpers/gateway";

title("partner token binding: none, the client certificate, a DPoP key");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH, and testCa() needs it");
  process.exit(0);
}
const ca = testCa({ name: "Partner CA" });
const certificate = ca.client("acme-reports");
const stolen = ca.client("someone-else");

const signing = await ed25519();
const secret = issueClientSecret();
const dpopSecret = issueClientSecret();
const g = gateway([
  {
    id: "acme-orders",
    active: true,
    revision: 1,
    clientAuth: { method: "client_secret", secrets: [secret.credential] },
    requestSigning: {
      alg: "ed25519",
      keys: [{ keyId: "k1", jwk: signing.jwk }],
    },
    tokenBinding: { mode: "none" },
    ipAllowlist: [],
  },
  {
    id: "acme-reports",
    active: true,
    revision: 1,
    clientAuth: {
      method: "tls_client_auth",
      thumbprints: [{ keyId: "c1", thumbprint: certificate.thumbprint }],
    },
    requestSigning: { alg: "off" },
    tokenBinding: { mode: "certificate" },
    ipAllowlist: [],
  },
  {
    id: "acme-mobile",
    active: true,
    revision: 1,
    clientAuth: { method: "client_secret", secrets: [dpopSecret.credential] },
    requestSigning: { alg: "off" },
    tokenBinding: { mode: "dpop" },
    ipAllowlist: [],
  },
] satisfies PartnerClient[]);
const sign = {
  alg: "ed25519",
  key: signing.pair.privateKey,
  keyId: "k1",
} as const;

/* ------------------------------------------------------------------ */
step("none: a Bearer token, on signed calls");
const plain = await token(g, "acme-orders", { secret: secret.secret });
show("token endpoint", { token_type: plain.body.token_type });
const plainToken = String(plain.body.access_token);
checkEqual(
  "a signed call passes",
  (await call(g, { token: plainToken, sign })).body,
  {
    client: "acme-orders",
    keyId: "k1",
    binding: "none",
  },
);
checkEqual(
  "the copied token without the key: refused",
  (await call(g, { token: plainToken })).code,
  "signature-missing",
);

/* ------------------------------------------------------------------ */
step("certificate: the token carries the certificate's thumbprint");
const bound = await token(
  g,
  "acme-reports",
  { certificate: true },
  { certificate: certificate.cert },
);
const boundToken = String(bound.body.access_token);
show("token endpoint", {
  status: bound.status,
  token_type: bound.body.token_type,
});
const withCert = await call(g, {
  token: boundToken,
  certificate: certificate.cert,
});
checkEqual(
  "a call with the certificate passes",
  [withCert.status, withCert.body.binding],
  [200, "certificate"],
);
checkEqual(
  "the token with no certificate: refused",
  (await call(g, { token: boundToken })).code,
  "certificate-missing",
);
checkEqual(
  "the token with another certificate: refused",
  (await call(g, { token: boundToken, certificate: stolen.cert })).code,
  "certificate-binding-mismatch",
);

/* ------------------------------------------------------------------ */
step(
  "dpop: the token carries the key's thumbprint, and every call proves the key",
);
const key = await dpopKey();
const dpop = await token(
  g,
  "acme-mobile",
  { secret: dpopSecret.secret },
  { dpop: key },
);
const dpopToken = String(dpop.body.access_token);
show("token endpoint", {
  status: dpop.status,
  token_type: dpop.body.token_type,
});
checkEqual("its token type is DPoP", dpop.body.token_type, "DPoP");
const withoutProof = await token(g, "acme-mobile", {
  secret: dpopSecret.secret,
});
checkEqual(
  "a token request without a proof: refused",
  [withoutProof.status, withoutProof.body.error],
  [400, "invalid_dpop_proof"],
);
const proven = await call(g, { token: dpopToken, dpop: key });
checkEqual(
  "a call with a fresh proof passes",
  [proven.status, proven.body.binding],
  [200, "dpop"],
);
checkEqual(
  "the token sent as Bearer: refused",
  (await call(g, { token: dpopToken })).code,
  "dpop-required",
);
checkEqual(
  "a proof made with another key: refused",
  (await call(g, { token: dpopToken, dpop: await dpopKey() })).code,
  "dpop-key-mismatch",
);
const once = await prepare({ token: dpopToken, dpop: key });
await deliver(g, once, undefined);
const again = await deliver(g, once, undefined);
checkEqual(
  "the same proof twice: refused",
  ((await again.json()) as { code: string }).code,
  "dpop-replay",
);

ca.cleanup();
summary();
