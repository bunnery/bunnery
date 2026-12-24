/**
 * `requireClientCertificate()`, `certificateBound()` and the socket-free
 * `fetch()` seam (`FetchInit.clientCertificate`) that feeds them.
 */
import { X509Certificate } from "node:crypto";
import { Buffer } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../../lib/BunHttpAdapter";
import { BunRouter } from "../../lib/BunRouter";
import { ConfigError } from "../../lib/errors";
import { noopLogger } from "../../lib/logging";
import {
  certificateBound,
  clientCertificate,
  mtls,
  requireClientCertificate,
} from "../../lib/mtls/index";
import type { RequireClientCertificateOptions } from "../../lib/mtls/index";
import { testCa } from "../../lib/mtls/testing";
import type { IssuedCertificate } from "../../lib/mtls/testing";
import { tlsFetch } from "./helpers";

const ca = testCa();
const billing = ca.client("billing-api", {
  uris: ["spiffe://example.test/billing-api"],
});
const orders = ca.client("orders-api", {
  uris: ["spiffe://example.test/orders-api"],
});
const next = ca.client("billing-api-next");
afterAll(() => ca.cleanup());

const der = (issued: IssuedCertificate) => new X509Certificate(issued.cert);

/** A router guarding `/p` with `options`. */
function guarded(options?: RequireClientCertificateOptions) {
  const router = new BunRouter();
  router.get("/p", requireClientCertificate(options), (req, res) => {
    res.json({ thumbprint: clientCertificate(req)?.thumbprint ?? null });
  });
  return router;
}

/** GET /p as `who` (or anonymously); status and body. */
async function as(router: BunRouter, who?: IssuedCertificate) {
  const response = await router.fetch(
    "/p",
    who === undefined ? {} : { clientCertificate: der(who) },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

describe("FetchInit.clientCertificate", () => {
  it("reports the certificate as source front, from an X509Certificate or its DER", async () => {
    const router = new BunRouter();
    router.get("/who", (req, res) => {
      const c = clientCertificate(req);
      res.json({
        source: c?.source ?? null,
        thumbprint: c?.thumbprint ?? null,
        uris: c?.uris ?? null,
      });
    });
    const expected = {
      source: "front",
      thumbprint: billing.thumbprint,
      uris: ["spiffe://example.test/billing-api"],
    };
    expect(
      await (
        await router.fetch("/who", { clientCertificate: der(billing) })
      ).json(),
    ).toEqual(expected);
    expect(
      await (
        await router.fetch("/who", {
          clientCertificate: new Uint8Array(der(billing).raw),
        })
      ).json(),
    ).toEqual(expected);
    expect(
      await (
        await router.fetch({ url: "/who", clientCertificate: der(billing) })
      ).json(),
    ).toEqual(expected);
    expect(
      await (
        await router.fetch(new Request("http://localhost/who"), {
          clientCertificate: der(billing),
        })
      ).json(),
    ).toEqual(expected);
    // control: without it, nothing
    expect(await (await router.fetch("/who")).json()).toEqual({
      source: null,
      thumbprint: null,
      uris: null,
    });
  });

  it("refuses anything but an X509Certificate or bytes", async () => {
    const router = new BunRouter();
    expect(() =>
      router.fetch("/who", { clientCertificate: billing.cert as never }),
    ).toThrow(TypeError);
  });

  it("works through an adapter's fetch() too", async () => {
    const adapter = new BunHttpAdapter();
    adapter.get("/who", (req, res) =>
      res.json(clientCertificate(req)?.thumbprint ?? null),
    );
    expect(
      await (
        await adapter.fetch("/who", { clientCertificate: der(orders) })
      ).json(),
    ).toBe(orders.thumbprint);
  });
});

describe("requireClientCertificate", () => {
  it("answers 401 client-certificate-required without a certificate", async () => {
    const { status, body } = await as(guarded());
    expect(status).toBe(401);
    expect(body).toMatchObject({
      code: "client-certificate-required",
      type: "urn:bun-common:error:client-certificate-required",
      status: 401,
    });
  });

  it("with no matcher, any believed certificate passes", async () => {
    expect((await as(guarded(), orders)).status).toBe(200);
  });

  it("matches thumbprints, two during a rotation, in any encoding", async () => {
    const hex = Buffer.from(next.thumbprint, "base64url").toString("hex");
    const router = guarded({ thumbprints: [billing.thumbprint, hex] });
    expect((await as(router, billing)).status).toBe(200);
    expect((await as(router, next)).status).toBe(200);
    const refused = await as(router, orders);
    expect(refused.status).toBe(401);
    expect(refused.body.code).toBe("client-certificate-unknown");
  });

  it("matches URI SANs", async () => {
    const router = guarded({ uris: ["spiffe://example.test/orders-api"] });
    expect((await as(router, orders)).status).toBe(200);
    expect((await as(router, billing)).status).toBe(401);
  });

  it("calls a thumbprint function per request, sync or async", async () => {
    let current = new Set([billing.thumbprint]);
    const sync = guarded({ thumbprints: () => current });
    expect((await as(sync, billing)).status).toBe(200);
    current = new Set([next.thumbprint]); // revoked by deleting it
    expect((await as(sync, billing)).status).toBe(401);
    const async = guarded({
      thumbprints: () => Promise.resolve([orders.thumbprint]),
    });
    expect((await as(async, orders)).status).toBe(200);
    expect((await as(async, billing)).status).toBe(401);
  });

  it("takes a match function, sync or async", async () => {
    let calls = 0;
    const router = guarded({
      match: (c) => {
        calls++;
        return Promise.resolve(c.subject === "CN=orders-api");
      },
    });
    expect((await as(router, orders)).status).toBe(200);
    expect((await as(router, billing)).status).toBe(401);
    expect(calls).toBe(2);
    expect((await as(guarded({ match: () => false }), billing)).status).toBe(
      401,
    );
  });

  it("refuses a malformed thumbprint at setup", () => {
    expect(() => requireClientCertificate({ thumbprints: ["nope"] })).toThrow(
      ConfigError,
    );
  });

  it("refuses a listener-verified request (no thumbprint) against thumbprints, and against uris", async () => {
    const server = ca.server();
    for (const options of [
      { thumbprints: [billing.thumbprint] },
      { uris: ["spiffe://example.test/billing-api"] },
    ]) {
      const adapter = new BunHttpAdapter(0, {
        server: {
          tls: mtls({
            cert: server.cert,
            key: server.key,
            clientCa: ca.cert,
            logger: noopLogger,
          }),
        },
      });
      adapter.get("/p", requireClientCertificate(options), (_req, res) =>
        res.end("in"),
      );
      adapter.get("/any", requireClientCertificate(), (_req, res) =>
        res.end("in"),
      );
      await adapter.listen(0);
      const port = adapter.getBunServer()!.port;
      try {
        const outcome = await tlsFetch(
          `https://127.0.0.1:${port}/p`,
          ca,
          billing,
        );
        expect(outcome).toMatchObject({ status: 401 });
        // control: the listener did verify it, and a rule with no matcher accepts that
        expect(
          await tlsFetch(`https://127.0.0.1:${port}/any`, ca, billing),
        ).toEqual({ status: 200, body: "in" });
      } finally {
        await adapter.close();
      }
    }
  });
});

describe("certificateBound (RFC 8705)", () => {
  let bound: ReturnType<typeof clientCertificate>;
  beforeAll(async () => {
    const router = new BunRouter();
    router.get("/", (req, res) => {
      bound = clientCertificate(req);
      void res.end();
    });
    await router.fetch("/", { clientCertificate: der(billing) });
  });

  it("is true only for the certificate the token is bound to", () => {
    expect(certificateBound({ "x5t#S256": billing.thumbprint }, bound)).toBe(
      true,
    );
    expect(
      certificateBound({ "x5t#S256": `${billing.thumbprint}=` }, bound),
    ).toBe(true);
    expect(certificateBound({ "x5t#S256": orders.thumbprint }, bound)).toBe(
      false,
    );
    expect(certificateBound({}, bound)).toBe(false);
    expect(certificateBound(undefined, bound)).toBe(false);
    expect(
      certificateBound({ "x5t#S256": billing.thumbprint }, undefined),
    ).toBe(false);
    expect(
      certificateBound(
        { "x5t#S256": billing.thumbprint },
        { ...bound!, thumbprint: undefined, source: "listener" },
      ),
    ).toBe(false);
  });
});
