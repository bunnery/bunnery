/**
 * A sibling service recognised by its client certificate, behind a proxy
 * that terminates mTLS and forwards what it verified.
 *
 * ```bash
 * bun 03-identity/service-certificate.ts
 * ```
 *
 * - The policy names the service's certificate by its thumbprint:
 *   `"x5t#S256:"` and the SHA-256 of its DER in 43 base64url characters
 *   (`thumbprintOf()` from `@bunnery/common/mtls`). A hex fingerprint is
 *   refused when the policy compiles, with the right spelling in the message.
 * - `forwardedClientCertificate()` believes the proxy's header (Envoy's
 *   `x-forwarded-client-cert` here) from the proxy's address alone, and
 *   removes it from every other request. It is registered before the engine,
 *   which reads `clientCertificate(req)` once per request, and only because
 *   the policy names a certificate.
 * - The recognised service is exempt from the lists, bans, counted rules and
 *   limits, like a service with a token; another certificate, or the same
 *   header sent from outside, is an ordinary client.
 * - The throwaway certificates come from `testCa()`, which needs `openssl`.
 */
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import process from "node:process";
import { BunRouter } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import { forwardedClientCertificate } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { compilePolicy, createSecurity } from "@bunnery/security";
import { requestSecurity, securityMiddleware } from "@bunnery/security/http";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("a sibling service known by its client certificate");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH, and testCa() needs it");
  process.exit(0);
}

const ca = testCa({ name: "Example internal CA" });
const billing = ca.client("billing-api");
const stranger = ca.client("someone-else");

/* ------------------------------------------------------------------ */
step(
  "the policy: billing-api by its certificate, one request a minute for everyone else",
);
const security = createSecurity<BunRequest>({
  policy: {
    serviceIdentity: {
      services: [
        { id: "billing-api", certificate: [`x5t#S256:${billing.thumbprint}`] },
      ],
    },
    limits: [{ id: "per-client", limit: 1, window: "1m" }],
  },
  logger: () => {},
});
show("billing-api's certificate", `x5t#S256:${billing.thumbprint}`);

let refusal = "";
try {
  const hex = createHash("sha256").update("any certificate").digest("hex");
  compilePolicy({
    serviceIdentity: { services: [{ id: "billing-api", certificate: [hex] }] },
  });
} catch (error) {
  refusal = (error as Error).message;
}
check("a hex fingerprint is refused at compile", refusal.includes("x5t#S256:"));

/* ------------------------------------------------------------------ */
step("the app: the proxy's header believed from 10.0.0.0/8, then the engine");
const app = new BunRouter();
app.use(forwardedClientCertificate({ from: "envoy", proxies: ["10.0.0.0/8"] }));
app.use(
  securityMiddleware(security, {
    router: app,
    trustProxy: ["10.0.0.0/8"],
    logger: () => {},
  }),
);
app.get("/invoices", (req, res) =>
  res.json({
    service: requestSecurity(req)?.decision?.subject.service ?? null,
  }),
);

/** Envoy's header for a certificate: its SHA-256 in hex. */
const xfcc = (thumbprint: string) =>
  `Hash=${Buffer.from(thumbprint, "base64url").toString("hex")}`;

/** Two calls in a row; the statuses and who each was. */
async function twice(peer: string, headers: Record<string, string>) {
  const out: { status: number; service: unknown }[] = [];
  for (let i = 0; i < 2; i++) {
    const response = await app.fetch("/invoices", {
      remoteAddress: peer,
      headers,
    });
    const body =
      response.status === 200
        ? ((await response.json()) as { service: unknown })
        : { service: null };
    out.push({ status: response.status, service: body.service });
  }
  return out;
}

/* ------------------------------------------------------------------ */
step("billing-api, through the proxy: recognised, and never limited");
const service = await twice("10.0.0.4", {
  "x-forwarded-client-cert": xfcc(billing.thumbprint),
  "x-forwarded-for": "198.51.100.50",
});
show("answers", service);
checkEqual("both answered, as billing-api", service, [
  { status: 200, service: "billing-api" },
  { status: 200, service: "billing-api" },
]);

/* ------------------------------------------------------------------ */
step("another certificate, through the proxy: an ordinary client");
const other = await twice("10.0.0.4", {
  "x-forwarded-client-cert": xfcc(stranger.thumbprint),
  "x-forwarded-for": "198.51.100.51",
});
show("answers", other);
checkEqual(
  "the second is over the limit",
  other.map((answer) => answer.status),
  [200, 429],
);

/* ------------------------------------------------------------------ */
step("billing-api's header sent from outside the proxy: not believed");
const forged = await twice("198.51.100.52", {
  "x-forwarded-client-cert": xfcc(billing.thumbprint),
});
show("answers", forged);
checkEqual(
  "an ordinary client, limited",
  forged.map((answer) => answer.status),
  [200, 429],
);
checkEqual("and not billing-api", forged[0]?.service, null);

security.close();
ca.cleanup();
summary();
