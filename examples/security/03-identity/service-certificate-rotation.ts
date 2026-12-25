/**
 * A service known by its client certificate, while that certificate is
 * replaced, beside a token, in a test without a handshake, and where no
 * certificate can be read.
 *
 * ```bash
 * bun 03-identity/service-certificate-rotation.ts
 * ```
 *
 * - `certificate` lists two thumbprints while a certificate is replaced:
 *   either one is the service.
 * - A service with a `verifier` (its token's SHA-256) and a `certificate`
 *   is recognised by either. When a request carries a matching
 *   certificate, the token is not read, so a wrong token beside it changes
 *   nothing.
 * - A socket-free `fetch()` takes the certificate in its init
 *   (`clientCertificate`, an `X509Certificate` or its DER), which is how a
 *   test puts one on a request; `explain()` reads it as the
 *   `certificateThumbprint` fact.
 * - On a plain `Bun.serve` (`withSecurity`) there is no certificate to
 *   read: a policy naming one logs a warning there, and those services are
 *   recognised by their tokens only.
 * - The throwaway certificates come from `testCa()`, which needs `openssl`.
 */
import { createHash, X509Certificate } from "node:crypto";
import process from "node:process";
import { BunRouter } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import { testCa } from "@bunnery/common/mtls/testing";
import { createSecurity, requestFacts } from "@bunnery/security";
import type { SecurityPolicy } from "@bunnery/security";
import { requestSecurity, securityMiddleware } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("a service's certificate: rotation, a token beside it, and tests");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH, and testCa() needs it");
  process.exit(0);
}

const ca = testCa({ name: "Example internal CA" });
const current = ca.client("billing-api");
const next = ca.client("billing-api-2026");
const stranger = ca.client("someone-else");

/** A token billing-api may also send; the policy holds only its SHA-256. */
const TOKEN = "billing-api-token-not-a-real-secret";
const verifier = `sha256:${createHash("sha256").update(TOKEN).digest("hex")}`;

const policy: SecurityPolicy = {
  serviceIdentity: {
    services: [
      {
        id: "billing-api",
        verifier,
        certificate: [
          `x5t#S256:${current.thumbprint}`,
          `x5t#S256:${next.thumbprint}`,
        ],
      },
    ],
  },
};

const security = createSecurity<BunRequest>({ policy, logger: () => {} });
const app = new BunRouter();
app.use(securityMiddleware(security, { router: app, logger: () => {} }));
app.get("/invoices", (req, res) =>
  res.json({
    service: requestSecurity(req)?.decision?.subject.service ?? null,
  }),
);

/** Who `/invoices` saw, for a request with `certificate` and `headers`. */
async function who(
  certificate: { cert: string } | undefined,
  headers: Record<string, string> = {},
) {
  const response = await app.fetch("/invoices", {
    remoteAddress: "198.51.100.7",
    headers,
    ...(certificate === undefined
      ? {}
      : { clientCertificate: new X509Certificate(certificate.cert) }),
  });
  return ((await response.json()) as { service: string | null }).service;
}

/* ------------------------------------------------------------------ */
step("two thumbprints while the certificate is replaced");
checkEqual(
  "today's certificate: billing-api",
  await who(current),
  "billing-api",
);
checkEqual("next year's: billing-api too", await who(next), "billing-api");
checkEqual("another certificate: nobody", await who(stranger), null);

/* ------------------------------------------------------------------ */
step("a token beside the certificate: either recognises it");
checkEqual(
  "the token alone",
  await who(undefined, { "x-service-token": TOKEN }),
  "billing-api",
);
checkEqual(
  "a wrong token alone: nobody",
  await who(undefined, { "x-service-token": "a-wrong-token" }),
  null,
);
checkEqual(
  "a matching certificate with a wrong token: billing-api (the token is not read)",
  await who(current, { "x-service-token": "a-wrong-token" }),
  "billing-api",
);

/* ------------------------------------------------------------------ */
step("explain() reads the certificate as certificateThumbprint");
const explained = await security.explain(
  requestFacts(new Request("http://app.test/invoices"), {
    peer: "198.51.100.7",
    certificateThumbprint: next.thumbprint,
  }),
);
show("the decision's subject", explained.decision.subject);
checkEqual(
  "the service is named from the thumbprint",
  explained.decision.subject.service,
  "billing-api",
);

/* ------------------------------------------------------------------ */
step("a plain Bun.serve has no certificate to read: a warning, tokens only");
const warnings: string[] = [];
const plain = createSecurity<Request>({
  policy,
  logger: (event) => {
    if (event.level === "warn") warnings.push(event.message);
  },
});
const handler = withSecurity(plain, () => new Response("ok"), {
  logger: (event) => {
    if (event.level === "warn") warnings.push(event.message);
  },
});
await (
  await handler(new Request("http://app.test/invoices"), {
    requestIP: () => ({ address: "198.51.100.7" }),
  })
).body?.cancel();
show("warnings", warnings);
checkEqual("the warning, word for word", warnings, [
  "@bunnery/security: withSecurity() has no client certificate to read on a plain Bun.serve, so the policy's service certificates never match: recognise those services by their tokens, or serve through installSecurity() or securityMiddleware() on @bunnery/common",
]);

plain.close();
security.close();
ca.cleanup();
summary();
