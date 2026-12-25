/**
 * Partner verification over @bunnery/common's `./mtls`: a client
 * certificate a trusted proxy forwards (`forwardedClientCertificate()`,
 * mounted before the token endpoint) authenticates a `tls_client_auth`
 * client by its thumbprint. The controls: another certificate is refused,
 * and the same header from an address that is not a proxy is ignored.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { BunRouter } from "@bunnery/common";
import { forwardedClientCertificate, thumbprintOf } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { partnerVerification } from "../../lib/partners/index";
import { client, INTERNAL, ORIGIN, TOKEN_ENDPOINT } from "./fixtures";

const ca = testCa();
afterAll(() => ca.cleanup());
const partnerCert = ca.client("acme-orders");
const otherCert = ca.client("someone-else");

const c = client({
  requestSigning: { alg: "off" },
  clientAuth: {
    method: "tls_client_auth",
    thumbprints: [{ keyId: "c1", thumbprint: thumbprintOf(partnerCert.cert) }],
  },
});

/** The token endpoint behind an Envoy that forwards the certificate from 10.0.0.0/8. */
function gateway(): BunRouter {
  const router = new BunRouter({ trustProxy: "10.0.0.0/8" });
  router.use(
    forwardedClientCertificate({ from: "envoy", proxies: ["10.0.0.0/8"] }),
  );
  const partners = partnerVerification({
    clients: (id) => (id === c.id ? c : undefined),
    token: () => undefined,
    publicOrigin: ORIGIN,
    replay: memoryReplayStore(),
    floor: "off",
    tokenEndpoint: TOKEN_ENDPOINT,
  });
  router.post(
    "/oauth/token",
    partners.tokenEndpoint(() => ({ access_token: "t", token_type: "Bearer" })),
  );
  return router;
}

/** A token request carrying `pem` in the XFCC header, from `peer`. */
async function token(router: BunRouter, pem: string, peer: string) {
  return await router.fetch(
    new Request(`${INTERNAL}/oauth/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-client-cert": `Cert="${encodeURIComponent(pem)}"`,
        "x-forwarded-for": "203.0.113.9",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: "acme-orders",
      }).toString(),
    }),
    { remoteAddress: peer },
  );
}

describe("tls_client_auth behind a proxy", () => {
  it("the forwarded certificate authenticates the client registered by its thumbprint", async () => {
    const response = await token(gateway(), partnerCert.cert, "10.0.0.2");
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { access_token: string }).access_token,
    ).toBe("t");
  });

  it("the control: another certificate is refused", async () => {
    const response = await token(gateway(), otherCert.cert, "10.0.0.2");
    expect(response.status).toBe(401);
  });

  it("the control: the header from an address that is not a proxy is ignored", async () => {
    const response = await token(gateway(), partnerCert.cert, "198.51.100.4");
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error_description?: string };
    expect(body.error_description).toContain(
      "no client authentication was presented",
    );
  });
});
