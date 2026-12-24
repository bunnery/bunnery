/**
 * The client's half: `withRoots()` adds a private CA to the public roots, and
 * one process can present several client certificates.
 */
import { rootCertificates } from "node:tls";
import { afterAll, describe, expect, it } from "bun:test";
import { noopLogger } from "../../lib/logging";
import { mtls, withRoots } from "../../lib/mtls/index";
import { testCa } from "../../lib/mtls/testing";

const ca = testCa();
const server = ca.server();
const billing = ca.client("billing-api");
const orders = ca.client("orders-api");
afterAll(() => ca.cleanup());

describe("withRoots", () => {
  it("is the public roots plus the private CA, which a server it signed then verifies against", async () => {
    const roots = withRoots(ca.cert);
    expect(roots).toHaveLength(rootCertificates.length + 1);
    expect(roots.slice(0, rootCertificates.length)).toEqual([
      ...rootCertificates,
    ]);
    const served = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { cert: server.cert, key: server.key },
      fetch: () => new Response("ok"),
    });
    try {
      const url = `https://127.0.0.1:${served.port}/`;
      const ok = await fetch(url, { tls: { ca: roots } } as RequestInit);
      expect(await ok.text()).toBe("ok");
      // control: the public roots alone do not verify it
      let refused = false;
      try {
        await fetch(url, { tls: { ca: [...rootCertificates] } } as RequestInit);
      } catch {
        refused = true;
      }
      expect(refused).toBe(true);
    } finally {
      await served.stop(true);
    }
  });

  it("takes several PEMs and refuses one with no certificate", () => {
    const second = testCa({ name: "Second CA" });
    try {
      expect(withRoots([ca.cert, second.cert])).toHaveLength(
        rootCertificates.length + 2,
      );
      expect(() => withRoots(billing.key)).toThrow(TypeError);
      expect(() =>
        withRoots(
          "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----",
        ),
      ).toThrow();
    } finally {
      second.cleanup();
    }
  });
});

describe("several outbound identities in one process", () => {
  it("each request presents its own certificate, even with keep-alive", async () => {
    const seen: string[] = [];
    const served = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: mtls({
        cert: server.cert,
        key: server.key,
        clientCa: ca.cert,
        logger: noopLogger,
      }),
      fetch: (_req, srv) => {
        seen.push(String(srv.requestIP(_req)?.port));
        return new Response("ok");
      },
    });
    try {
      const url = `https://127.0.0.1:${served.port}/`;
      for (const identity of [billing, orders, billing, orders]) {
        const response = await fetch(url, {
          tls: { ca: ca.cert, cert: identity.cert, key: identity.key },
        } as RequestInit);
        expect(await response.text()).toBe("ok");
      }
      // Two pooled connections, one per certificate, reused alternately.
      expect(seen[0]).toBe(seen[2]);
      expect(seen[1]).toBe(seen[3]);
      expect(seen[0]).not.toBe(seen[1]);
    } finally {
      await served.stop(true);
    }
  });
});
