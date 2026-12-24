/**
 * Proxy mode: `forwardedClientCertificate()` believes a proxy's header from
 * the proxies it trusts, by the socket peer alone, and strips it from
 * everyone else. Every fixture is made from a real certificate of a
 * throwaway CA, so a parser bug cannot hide behind a hand-written value.
 */
import { createHash, X509Certificate } from "node:crypto";
import { Buffer } from "node:buffer";
import { afterAll, describe, expect, it, setSystemTime } from "bun:test";
import { BunRouter } from "../../lib/BunRouter";
import { ConfigError } from "../../lib/errors";
import {
  clientCertificate,
  forwardedClientCertificate,
} from "../../lib/mtls/index";
import type { ForwardedClientCertificateOptions } from "../../lib/mtls/index";
import { testCa } from "../../lib/mtls/testing";

const ca = testCa();
const foreign = testCa({ name: "Other CA" });
const client = ca.client("billing-api", {
  uris: ["spiffe://example.test/ns/prod/sa/billing-api"],
  dns: ["billing.internal"],
});
const rogue = foreign.client("rogue");
afterAll(() => {
  ca.cleanup();
  foreign.cleanup();
});

const x509 = new X509Certificate(client.cert);
const der = Buffer.from(x509.raw);
const sfBinary = `:${der.toString("base64")}:`;
const urlPem = encodeURIComponent(client.cert);
const hexHash = createHash("sha256").update(der).digest("hex");

const PROXY = "10.0.0.4";
const OUTSIDER = "203.0.113.9";

/** A router with the middleware, answering what the handler sees. */
function app(
  options: Omit<ForwardedClientCertificateOptions, "proxies"> & {
    proxies?: ForwardedClientCertificateOptions["proxies"];
  },
  watch: string[] = [],
) {
  const router = new BunRouter();
  router.use(
    forwardedClientCertificate({ proxies: ["10.0.0.0/8"], ...options }),
  );
  router.get("/who", (req, res) => {
    const c = clientCertificate(req);
    res.json({
      certificate:
        c === undefined
          ? null
          : {
              source: c.source,
              thumbprint: c.thumbprint,
              uris: c.uris,
              dnsNames: c.dnsNames,
              subject: c.subject ?? null,
              parsed: c.certificate !== undefined,
            },
      headers: Object.fromEntries(
        watch.map((name) => [name, req.getHeader(name)]),
      ),
    });
  });
  return router;
}

/** GET /who from `peer` with `headers`; the JSON body and status. */
async function ask(
  router: BunRouter,
  peer: string,
  headers: Record<string, string>,
) {
  const response = await router.fetch("/who", { headers, remoteAddress: peer });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

const full = {
  source: "proxy",
  thumbprint: client.thumbprint,
  uris: ["spiffe://example.test/ns/prod/sa/billing-api"],
  dnsNames: ["billing.internal"],
  subject: "CN=billing-api",
  parsed: true,
};

describe("each preset, from a trusted proxy", () => {
  const cases: [
    string,
    ForwardedClientCertificateOptions["from"],
    Record<string, string>,
  ][] = [
    ["rfc9440", "rfc9440", { "client-cert": sfBinary }],
    ["cloudflare", "cloudflare", { "client-cert": sfBinary }],
    [
      "envoy (Cert and Hash)",
      "envoy",
      {
        "x-forwarded-client-cert": `By=spiffe://example.test/gw;Hash=${hexHash};Cert="${urlPem}";Subject="CN=billing-api";URI=spiffe://example.test/ns/prod/sa/billing-api`,
      },
    ],
    [
      "aws-alb (verify mode)",
      "aws-alb",
      { "x-amzn-mtls-clientcert-leaf": urlPem },
    ],
    [
      "gcp",
      "gcp",
      { "client-cert": sfBinary, "x-client-cert-chain-verified": "true" },
    ],
    [
      "nginx",
      "nginx",
      { "x-ssl-client-cert": urlPem, "x-ssl-client-verify": "SUCCESS" },
    ],
    [
      "traefik",
      "traefik",
      { "x-forwarded-tls-client-cert": der.toString("base64") },
    ],
  ];
  for (const [name, from, headers] of cases) {
    it(`${name}: reads the certificate`, async () => {
      const { status, body } = await ask(app({ from }), PROXY, headers);
      expect(status).toBe(200);
      expect(body.certificate).toEqual(full);
    });
  }

  it("envoy: reads the last element (the nearest proxy's), and a Hash-only element as a thumbprint", async () => {
    const router = app({ from: "envoy" });
    const other = createHash("sha256")
      .update(new X509Certificate(rogue.cert).raw)
      .digest("hex");
    const { body } = await ask(router, PROXY, {
      "x-forwarded-client-cert": `Hash=${other},Hash=${hexHash}`,
    });
    expect(body.certificate).toEqual({
      source: "proxy",
      thumbprint: client.thumbprint,
      uris: [],
      dnsNames: [],
      subject: null,
      parsed: false,
    });
  });

  it("envoy: a Hash that does not match its Cert is malformed", async () => {
    const other = createHash("sha256").update("x").digest("hex");
    const { status, body } = await ask(app({ from: "envoy" }), PROXY, {
      "x-forwarded-client-cert": `Hash=${other};Cert="${urlPem}"`,
    });
    expect(status).toBe(400);
    expect(body).toMatchObject({
      code: "client-certificate-malformed",
      type: "urn:bun-common:error:client-certificate-malformed",
      status: 400,
    });
  });

  it("gcp and nginx without the verified flag (or with a failure) have no certificate", async () => {
    expect(
      (await ask(app({ from: "gcp" }), PROXY, { "client-cert": sfBinary })).body
        .certificate,
    ).toBeNull();
    expect(
      (
        await ask(app({ from: "gcp" }), PROXY, {
          "client-cert": sfBinary,
          "x-client-cert-chain-verified": "false",
        })
      ).body.certificate,
    ).toBeNull();
    expect(
      (
        await ask(app({ from: "nginx" }), PROXY, {
          "x-ssl-client-cert": urlPem,
          "x-ssl-client-verify": "FAILED:certificate has expired",
        })
      ).body.certificate,
    ).toBeNull();
    // control: the same with the flag set is read
    expect(
      (
        await ask(app({ from: "nginx" }), PROXY, {
          "x-ssl-client-cert": urlPem,
          "x-ssl-client-verify": "SUCCESS",
        })
      ).body.certificate,
    ).toEqual(full);
  });

  it("header and verifiedHeader override a preset's names", async () => {
    const router = app({
      from: "nginx",
      header: "X-Client-Cert",
      verifiedHeader: "X-Client-Verify",
    });
    expect(
      (
        await ask(router, PROXY, {
          "x-client-cert": urlPem,
          "x-client-verify": "SUCCESS",
        })
      ).body.certificate,
    ).toEqual(full);
  });

  it("no header from a trusted proxy means no certificate", async () => {
    expect(
      (await ask(app({ from: "rfc9440" }), PROXY, {})).body.certificate,
    ).toBeNull();
  });
});

describe("thumbprint-only headers", () => {
  const router = app({
    from: { header: "x-client-cert-sha256", thumbprint: true },
  });
  it("reads each of the four encodings as the same value", async () => {
    const bytes = Buffer.from(client.thumbprint, "base64url");
    for (const value of [
      client.thumbprint,
      bytes.toString("hex"),
      x509.fingerprint256,
      bytes.toString("base64"),
    ]) {
      const { body } = await ask(router, PROXY, {
        "x-client-cert-sha256": value,
      });
      expect(
        (body.certificate as { thumbprint: string }).thumbprint,
        value,
      ).toBe(client.thumbprint);
    }
  });

  it("refuses a 42-character value with 400", async () => {
    const { status, body } = await ask(router, PROXY, {
      "x-client-cert-sha256": client.thumbprint.slice(0, 42),
    });
    expect(status).toBe(400);
    expect(body.code).toBe("client-certificate-malformed");
  });
});

describe("from anyone but a trusted proxy", () => {
  const watch = ["client-cert", "x-client-cert-chain-verified"];

  it("the header is removed before the handler, and no certificate is reported", async () => {
    const { status, body } = await ask(app({ from: "gcp" }, watch), OUTSIDER, {
      "client-cert": sfBinary,
      "x-client-cert-chain-verified": "true",
    });
    expect(status).toBe(200);
    expect(body.certificate).toBeNull();
    expect(body.headers).toEqual({
      "client-cert": null,
      "x-client-cert-chain-verified": null,
    });
  });

  it("control: without the middleware, the handler would see the forged header", async () => {
    const router = new BunRouter();
    router.get("/who", (req, res) =>
      res.json({
        header: req.getHeader("client-cert"),
        certificate: clientCertificate(req) ?? null,
      }),
    );
    const response = await router.fetch("/who", {
      headers: { "client-cert": sfBinary },
      remoteAddress: OUTSIDER,
    });
    expect(await response.json()).toEqual({
      header: sfBinary,
      certificate: null,
    });
  });

  it("a trusted address in X-Forwarded-For, not the socket, is not trusted", async () => {
    const { body } = await ask(
      app({ from: "rfc9440" }, ["client-cert"]),
      OUTSIDER,
      { "client-cert": sfBinary, "x-forwarded-for": PROXY },
    );
    expect(body.certificate).toBeNull();
    expect(body.headers).toEqual({ "client-cert": null });
  });

  it("a request with no peer (a socket-free fetch) is not trusted", async () => {
    const response = await app({ from: "rfc9440" }).fetch("/who", {
      headers: { "client-cert": sfBinary },
    });
    expect(
      ((await response.json()) as { certificate: unknown }).certificate,
    ).toBeNull();
  });

  it("an IPv4-mapped IPv6 peer is matched as IPv4", async () => {
    expect(
      (
        await ask(app({ from: "rfc9440" }), `::ffff:${PROXY}`, {
          "client-cert": sfBinary,
        })
      ).body.certificate,
    ).toEqual(full);
    expect(
      (
        await ask(app({ from: "rfc9440" }), `::ffff:${OUTSIDER}`, {
          "client-cert": sfBinary,
        })
      ).body.certificate,
    ).toBeNull();
  });

  it("proxies may be a function of the address", async () => {
    const router = app({
      from: "rfc9440",
      proxies: (address) => address === PROXY,
    });
    expect(
      (await ask(router, PROXY, { "client-cert": sfBinary })).body.certificate,
    ).toEqual(full);
    expect(
      (await ask(router, "10.0.0.5", { "client-cert": sfBinary })).body
        .certificate,
    ).toBeNull();
  });
});

describe("a request through serveMtls()", () => {
  it("keeps the front's certificate, and the forwarded header is removed", async () => {
    const response = await app({ from: "rfc9440" }, ["client-cert"]).fetch(
      "/who",
      {
        headers: {
          "client-cert": `:${Buffer.from(new X509Certificate(rogue.cert).raw).toString("base64")}:`,
        },
        remoteAddress: PROXY,
        clientCertificate: x509,
      },
    );
    const body = (await response.json()) as {
      certificate: { source: string; thumbprint: string };
      headers: Record<string, unknown>;
    };
    expect(body.certificate.source).toBe("front");
    expect(body.certificate.thumbprint).toBe(client.thumbprint);
    expect(body.headers).toEqual({ "client-cert": null });
  });

  it("control: the same request without a front certificate reads the header", async () => {
    const { body } = await ask(app({ from: "rfc9440" }), PROXY, {
      "client-cert": `:${Buffer.from(new X509Certificate(rogue.cert).raw).toString("base64")}:`,
    });
    expect((body.certificate as { thumbprint: string }).thumbprint).toBe(
      rogue.thumbprint,
    );
  });
});

describe("malformed values from a trusted proxy", () => {
  it("answer 400 problem+json, not a pass", async () => {
    for (const [from, headers] of [
      ["rfc9440", { "client-cert": "MIIB-no-colons" }],
      ["rfc9440", { "client-cert": ":not*base64:" }],
      [
        "rfc9440",
        {
          "client-cert": `:${Buffer.from("not a certificate").toString("base64")}:`,
        },
      ],
      ["aws-alb", { "x-amzn-mtls-clientcert-leaf": "%E0%A4%A" }],
      ["aws-alb", { "x-amzn-mtls-clientcert-leaf": "no pem here" }],
      ["envoy", { "x-forwarded-client-cert": 'By=x;Cert="unterminated' }],
      ["envoy", { "x-forwarded-client-cert": "By=spiffe://example.test/gw" }],
      ["traefik", { "x-forwarded-tls-client-cert": "%%%" }],
    ] as const) {
      const response = await app({ from }).fetch("/who", {
        headers,
        remoteAddress: PROXY,
      });
      expect(response.status, `${from} ${JSON.stringify(headers)}`).toBe(400);
      expect(response.headers.get("content-type")).toStartWith(
        "application/problem+json",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("a parse function of the app's own", () => {
  it("may return DER, a thumbprint or undefined, and a throw is malformed", async () => {
    const make = (parse: (value: string) => Uint8Array | string | undefined) =>
      app({ from: { header: "cf-client-cert-der-base64", parse } });
    const header = { "cf-client-cert-der-base64": der.toString("base64") };
    expect(
      (
        await ask(
          make((v) => Uint8Array.fromBase64(v)),
          PROXY,
          header,
        )
      ).body.certificate,
    ).toEqual(full);
    expect(
      (
        (
          await ask(
            make(() => client.thumbprint),
            PROXY,
            header,
          )
        ).body.certificate as { thumbprint: string }
      ).thumbprint,
    ).toBe(client.thumbprint);
    expect(
      (
        await ask(
          make(() => undefined),
          PROXY,
          header,
        )
      ).body.certificate,
    ).toBeNull();
    expect(
      (
        await ask(
          make(() => {
            throw new Error("no");
          }),
          PROXY,
          header,
        )
      ).status,
    ).toBe(400);
  });
});

describe("verify: checking the certificate here too", () => {
  const passthrough = (pem: string) => ({
    "x-amzn-mtls-clientcert": encodeURIComponent(pem),
  });

  it("aws-alb with verify reads the passthrough chain and verifies it", async () => {
    const intermediate = ca.intermediate("Issuing CA");
    const leaf = intermediate.client("chained-api");
    const router = app({ from: "aws-alb", verify: { ca: ca.cert } });
    const { body } = await ask(
      router,
      PROXY,
      passthrough(`${leaf.cert}${intermediate.cert}`),
    );
    expect((body.certificate as { thumbprint: string }).thumbprint).toBe(
      leaf.thumbprint,
    );
    // a certificate from another CA does not verify
    expect((await ask(router, PROXY, passthrough(rogue.cert))).status).toBe(
      400,
    );
    // the leaf without its intermediate does not verify either
    expect((await ask(router, PROXY, passthrough(leaf.cert))).status).toBe(400);
  });

  it("control: without verify, aws-alb ignores the unverified passthrough header", async () => {
    expect(
      (await ask(app({ from: "aws-alb" }), PROXY, passthrough(rogue.cert))).body
        .certificate,
    ).toBeNull();
  });

  it("refuses an expired certificate and one without clientAuth", async () => {
    const router = app({ from: "aws-alb", verify: { ca: ca.cert } });
    const expired = ca.client("expired-api", {
      notBefore: new Date(Date.now() - 3 * 86_400_000),
      notAfter: new Date(Date.now() - 86_400_000),
    });
    const serverOnly = ca.client("server-only", {
      extendedKeyUsage: "serverAuth",
    });
    expect((await ask(router, PROXY, passthrough(expired.cert))).status).toBe(
      400,
    );
    expect(
      (await ask(router, PROXY, passthrough(serverOnly.cert))).status,
    ).toBe(400);
    expect((await ask(router, PROXY, passthrough(client.cert))).status).toBe(
      200,
    );
  });

  it("a cached answer ends when the CA expires, not only the leaf", async () => {
    // A CA valid for a day that issued a leaf valid for ninety: the first
    // request verifies and is cached; once the CA has expired the same
    // header must be refused, though the leaf's own dates still hold.
    const shortCa = testCa({ name: "Short CA", days: 1 });
    try {
      const leaf = shortCa.client("long-lived-api", {
        notBefore: new Date(Date.now() - 60_000),
        notAfter: new Date(Date.now() + 90 * 86_400_000),
      });
      const router = app({ from: "aws-alb", verify: { ca: shortCa.cert } });
      expect((await ask(router, PROXY, passthrough(leaf.cert))).status).toBe(
        200,
      );
      setSystemTime(new Date(Date.now() + 2 * 86_400_000));
      try {
        expect((await ask(router, PROXY, passthrough(leaf.cert))).status).toBe(
          400,
        );
      } finally {
        setSystemTime();
      }
    } finally {
      shortCa.cleanup();
    }
  });
});

describe("setup", () => {
  it("refuses an unknown preset, empty or invalid proxies, and a verify.ca with no certificate", () => {
    expect(() =>
      forwardedClientCertificate({
        from: "haproxy" as never,
        proxies: ["10.0.0.1"],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      forwardedClientCertificate({ from: "rfc9440", proxies: [] }),
    ).toThrow(/proxies/);
    expect(() =>
      forwardedClientCertificate({ from: "rfc9440" } as never),
    ).toThrow(/proxies/);
    expect(() =>
      forwardedClientCertificate({
        from: "rfc9440",
        proxies: ["not-an-address"],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      forwardedClientCertificate({
        from: "rfc9440",
        proxies: ["10.0.0.1"],
        verify: { ca: "nothing" },
      }),
    ).toThrow(/verify.ca/);
    expect(() =>
      forwardedClientCertificate({
        from: { header: "x" },
        proxies: ["10.0.0.1"],
      }),
    ).toThrow(/exactly one/);
  });

  it("caches a parsed value: the same header twice gives the same object", async () => {
    const seen: unknown[] = [];
    const router = new BunRouter();
    router.use(forwardedClientCertificate({ from: "rfc9440", proxies: PROXY }));
    router.get("/who", (req, res) => {
      seen.push(clientCertificate(req));
      void res.end();
    });
    for (let i = 0; i < 2; i++)
      await router.fetch("/who", {
        headers: { "client-cert": sfBinary },
        remoteAddress: PROXY,
      });
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
    // control: with cacheSize 0 each request parses again
    const uncached = new BunRouter();
    uncached.use(
      forwardedClientCertificate({
        from: "rfc9440",
        proxies: PROXY,
        cacheSize: 0,
      }),
    );
    uncached.get("/who", (req, res) => {
      seen.push(clientCertificate(req));
      void res.end();
    });
    for (let i = 0; i < 2; i++)
      await uncached.fetch("/who", {
        headers: { "client-cert": sfBinary },
        remoteAddress: PROXY,
      });
    expect(seen[2]).not.toBe(seen[3]);
    expect(seen[2]).toEqual(seen[3]);
  });
});
