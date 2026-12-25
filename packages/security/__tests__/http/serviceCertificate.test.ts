/**
 * Service identity by client certificate through the integrations (mtls
 * plan §4.4, §7, PR-T6): the route stage reads `clientCertificate(req)`
 * only when the policy names a certificate; behind a trusted proxy and
 * through the socket-free front a named certificate is the service;
 * `installSecurity` and `withSecurity` say what they cannot see. Each with
 * its negative control.
 */
import { Buffer } from "node:buffer";
import { X509Certificate } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  spyOn,
} from "bun:test";
import { BunHttpAdapter, BunRouter, createTestLogger } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import { forwardedClientCertificate } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import type { IssuedCertificate, TestCa } from "@bunnery/common/mtls/testing";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { certificateSource } from "../../lib/http/certificate";
import {
  installSecurity,
  requestSecurity,
  securityMiddleware,
} from "../../lib/http/index";
import { withSecurity } from "../../lib/serve/index";

let ca: TestCa;
let billing: IssuedCertificate;
let stranger: IssuedCertificate;

beforeAll(() => {
  ca = testCa();
  billing = ca.client("billing-api");
  stranger = ca.client("stranger");
});
afterAll(() => ca.cleanup());

/** billing-api by its certificate; one request a minute per address for everyone else. */
const policy = (): SecurityPolicy => ({
  serviceIdentity: {
    services: [
      { id: "billing-api", certificate: [`x5t#S256:${billing.thumbprint}`] },
    ],
  },
  limits: [{ id: "ip", limit: 1, window: "1m" }],
});

/** A router guarded by the middleware, answering with the service it was recognised as. */
function guarded(given: SecurityPolicy, behindProxy = false) {
  const security = createSecurity<BunRequest>({
    policy: given,
    logger: () => {},
  });
  const router = new BunRouter();
  if (behindProxy) {
    router.use(
      forwardedClientCertificate({
        from: { header: "x-client-cert-sha256", thumbprint: true },
        proxies: ["10.0.0.0/8"],
      }),
    );
  }
  router.use(
    securityMiddleware(security, {
      router,
      logger: () => {},
      // Behind the proxy, the client is the address it forwards.
      ...(behindProxy ? { trustProxy: ["10.0.0.0/8"] } : {}),
    }),
  );
  router.get("/x", (req, res) =>
    res.send(requestSecurity(req)?.decision?.subject.service ?? "-"),
  );
  return router;
}

/** Two calls in a row: the second is over the limit unless the caller is exempt. */
async function twice(
  router: BunRouter,
  init: Parameters<BunRouter["fetch"]>[1],
): Promise<[number, string][]> {
  const out: [number, string][] = [];
  for (let i = 0; i < 2; i++) {
    const response = await router.fetch("/x", init);
    out.push([response.status, await response.text()]);
  }
  return out;
}

describe("behind a trusted proxy (forwardedClientCertificate)", () => {
  /** The proxy's header: the certificate's SHA-256 in hex, as many proxies forward it. */
  const hexOf = (certificate: IssuedCertificate) =>
    Buffer.from(certificate.thumbprint, "base64url").toString("hex");

  it("a named certificate is the service, exempt from the global limits", async () => {
    const router = guarded(policy(), true);
    expect(
      await twice(router, {
        remoteAddress: "10.0.0.4",
        headers: {
          "x-client-cert-sha256": hexOf(billing),
          "x-forwarded-for": "198.51.100.40",
        },
      }),
    ).toEqual([
      [200, "billing-api"],
      [200, "billing-api"],
    ]);
  });

  it("negative control: another certificate is an ordinary client", async () => {
    const router = guarded(policy(), true);
    const results = await twice(router, {
      remoteAddress: "10.0.0.5",
      headers: {
        "x-client-cert-sha256": hexOf(stranger),
        "x-forwarded-for": "198.51.100.41",
      },
    });
    expect(results.map(([status]) => status)).toEqual([200, 429]);
    expect(results[0]?.[1]).toBe("-");
  });

  it("negative control: the same header from a peer that is not the proxy is not believed", async () => {
    const router = guarded(policy(), true);
    const results = await twice(router, {
      remoteAddress: "198.51.100.9",
      headers: { "x-client-cert-sha256": hexOf(billing) },
    });
    expect(results.map(([status]) => status)).toEqual([200, 429]);
    expect(results[0]?.[1]).toBe("-");
  });
});

describe("through the socket-free front (fetch's clientCertificate)", () => {
  it("a named certificate is the service; another, or none, is not", async () => {
    const router = guarded(policy());
    expect(
      await twice(router, {
        remoteAddress: "198.51.100.10",
        clientCertificate: new X509Certificate(billing.cert),
      }),
    ).toEqual([
      [200, "billing-api"],
      [200, "billing-api"],
    ]);
    const other = await twice(router, {
      remoteAddress: "198.51.100.11",
      clientCertificate: new X509Certificate(stranger.cert),
    });
    expect(other.map(([status]) => status)).toEqual([200, 429]);
    const none = await twice(router, { remoteAddress: "198.51.100.12" });
    expect(none.map(([status]) => status)).toEqual([200, 429]);
  });
});

describe("costs nothing when unused", () => {
  it("with no certificate in the policy, the certificate is never read", async () => {
    const read = spyOn(certificateSource, "thumbprint");
    try {
      const router = guarded({
        serviceIdentity: {
          services: [{ id: "reports", verifier: `sha256:${"a".repeat(64)}` }],
        },
      });
      await router.fetch("/x", {
        remoteAddress: "198.51.100.20",
        clientCertificate: new X509Certificate(billing.cert),
      });
      await router.fetch("/x", { remoteAddress: "198.51.100.20" });
      expect(read).toHaveBeenCalledTimes(0);
      // Negative control: a policy naming a certificate reads it once a request.
      const named = guarded(policy());
      await named.fetch("/x", { remoteAddress: "198.51.100.21" });
      await named.fetch("/x", { remoteAddress: "198.51.100.22" });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      read.mockRestore();
    }
  });

  it("follows a policy loaded later", async () => {
    const read = spyOn(certificateSource, "thumbprint");
    try {
      const security = createSecurity<BunRequest>({
        policy: {},
        logger: () => {},
      });
      const router = new BunRouter();
      router.use(securityMiddleware(security, { router, logger: () => {} }));
      router.get("/x", (_req, res) => res.send("x"));
      await router.fetch("/x", { remoteAddress: "198.51.100.23" });
      expect(read).toHaveBeenCalledTimes(0);
      security.load(policy());
      await router.fetch("/x", { remoteAddress: "198.51.100.23" });
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });
});

describe("where the certificate cannot be seen", () => {
  const open: BunHttpAdapter[] = [];
  afterEach(async () => {
    for (const app of open.splice(0)) await app.close();
  });

  it("installSecurity() warns, and recognises the service from the route stage on", async () => {
    const { logger, events } = createTestLogger();
    const app = new BunHttpAdapter(0, { logger: () => {} });
    open.push(app);
    const security = createSecurity<BunRequest>({
      policy: policy(),
      logger: () => {},
    });
    await installSecurity(app, security, { logger, selfTest: false });
    app.get("/x", (req, res) =>
      res.send(requestSecurity(req)?.decision?.subject.service ?? "-"),
    );
    const warnings = events.filter((event) => event.level === "warn");
    expect(warnings.map((event) => event.message)).toEqual([
      expect.stringContaining("installSecurity()'s early stage runs too soon"),
    ]);
    const response = await app.fetch("/x", {
      remoteAddress: "198.51.100.30",
      clientCertificate: new X509Certificate(billing.cert),
    });
    expect(await response.text()).toBe("billing-api");
  });

  it("negative control: installSecurity() does not warn for a policy naming no certificate", async () => {
    const { logger, events } = createTestLogger();
    const app = new BunHttpAdapter(0, { logger: () => {} });
    open.push(app);
    const security = createSecurity<BunRequest>({
      policy: {},
      logger: () => {},
    });
    await installSecurity(app, security, { logger, selfTest: false });
    expect(events.filter((event) => event.level === "warn")).toEqual([]);
  });

  it("withSecurity() warns that a plain Bun.serve has no certificate to read, and only then", () => {
    const { logger, events } = createTestLogger();
    withSecurity(
      createSecurity({ policy: policy() }),
      () => new Response("x"),
      {
        logger,
      },
    );
    expect(events.map((event) => event.message)).toEqual([
      expect.stringContaining(
        "withSecurity() has no client certificate to read",
      ),
    ]);
    const quiet = createTestLogger();
    withSecurity(createSecurity({ policy: {} }), () => new Response("x"), {
      logger: quiet.logger,
    });
    expect(quiet.events).toEqual([]);
  });
});
