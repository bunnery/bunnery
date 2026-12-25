/**
 * The listener's half: `mtls()` options on the adapter's `server.tls`, with
 * real handshakes against a throwaway CA.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../../lib/BunHttpAdapter";
import { ConfigError } from "../../lib/errors";
import { createTestLogger, noopLogger } from "../../lib/logging";
import {
  certificateExpiry,
  checkMtlsTls,
  clientCertificate,
  mtls,
} from "../../lib/mtls/index";
import { testCa } from "../../lib/mtls/testing";
import type { IssuedCertificate, TestCa } from "../../lib/mtls/testing";
import { refused, tlsFetch } from "./helpers";

let ca: TestCa;
let foreign: TestCa;
let server: IssuedCertificate;
let client: IssuedCertificate;
let revokedClient: IssuedCertificate;
let wrongUsage: IssuedCertificate;
let rogue: IssuedCertificate;
let crl: string;

beforeAll(() => {
  ca = testCa({ days: 2 });
  foreign = testCa({ name: "Other CA" });
  server = ca.server();
  client = ca.client("billing-api", {
    uris: ["spiffe://example.test/billing-api"],
  });
  revokedClient = ca.client("revoked-api");
  wrongUsage = ca.client("server-as-client", {
    extendedKeyUsage: "serverAuth",
  });
  rogue = foreign.client("rogue");
  crl = ca.revoke(revokedClient);
});
afterAll(() => {
  ca.cleanup();
  foreign.cleanup();
});

/** An adapter listening with `tls`, answering what `clientCertificate()` says. */
async function listening(tls: unknown) {
  const adapter = new BunHttpAdapter(0, { server: { tls } as never });
  adapter.get("/who", (req, res) => {
    const certificate = clientCertificate(req);
    res.json(
      certificate === undefined
        ? null
        : {
            source: certificate.source,
            thumbprint: certificate.thumbprint ?? null,
          },
    );
  });
  await adapter.listen(0);
  const port = adapter.getBunServer()!.port;
  return { adapter, url: `https://127.0.0.1:${port}/who` };
}

describe("a listener built with mtls()", () => {
  it("admits a trusted client and marks its requests verified by the listener", async () => {
    const { adapter, url } = await listening(
      mtls({
        cert: server.cert,
        key: server.key,
        clientCa: ca.cert,
        crl,
        logger: noopLogger,
      }),
    );
    try {
      const ok = await tlsFetch(url, ca, client);
      expect(ok).toEqual({
        status: 200,
        body: JSON.stringify({ source: "listener", thumbprint: null }),
      });
      for (const [what, certificate] of [
        ["no certificate", undefined],
        ["a foreign CA's", rogue],
        ["one without clientAuth", wrongUsage],
        ["a revoked one", revokedClient],
      ] as const) {
        expect(refused(await tlsFetch(url, ca, certificate)), what).toBe(true);
      }
      // A socket-free fetch() never went through the handshake.
      const viaFetch = await adapter.fetch("/who");
      expect(await viaFetch.json()).toBeNull();
    } finally {
      await adapter.close();
    }
  });

  it("control: requestCert with rejectUnauthorized: false, built by hand, admits anyone and vouches for no one", async () => {
    const { adapter, url } = await listening({
      cert: server.cert,
      key: server.key,
      ca: ca.cert,
      requestCert: true,
      rejectUnauthorized: false,
    });
    try {
      expect(await tlsFetch(url, ca)).toEqual({ status: 200, body: "null" });
      expect(await tlsFetch(url, ca, rogue)).toEqual({
        status: 200,
        body: "null",
      });
    } finally {
      await adapter.close();
    }
  });
});

describe("mtls() refuses what verifies nothing", () => {
  const base = () => ({
    cert: server.cert,
    key: server.key,
    clientCa: ca.cert,
    logger: noopLogger,
  });

  it("returns Bun's tls options with requestCert and rejectUnauthorized on", () => {
    const tls = mtls({ ...base(), crl });
    // the logger is the setup's, not part of what Bun.serve gets
    expect(tls).toEqual({
      cert: server.cert,
      key: server.key,
      ca: ca.cert,
      requestCert: true,
      rejectUnauthorized: true,
      crl: [crl],
    });
  });

  // Bun.serve, like node:https, reads only the first CRL of one string: so
  // mtls() hands each over in a string of its own.
  it("checks every CA's CRL, given as a list or as one PEM text", async () => {
    const revokedThere = foreign.client("revoked-there");
    const crlThere = foreign.revoke(revokedThere);
    for (const given of [[crl, crlThere], `${crl}\n${crlThere}`]) {
      const tls = mtls({
        ...base(),
        clientCa: [ca.cert, foreign.cert],
        crl: given,
      });
      expect(tls.crl).toEqual([crl, crlThere]);
      const { adapter, url } = await listening(tls);
      try {
        expect(await tlsFetch(url, ca, client)).toMatchObject({ status: 200 });
        expect(await tlsFetch(url, ca, rogue)).toMatchObject({ status: 200 });
        expect(refused(await tlsFetch(url, ca, revokedClient))).toBe(true);
        expect(refused(await tlsFetch(url, ca, revokedThere))).toBe(true);
      } finally {
        await adapter.close();
      }
    }
  });

  // OpenSSL's rule with a CRL set: a client whose CA has no CRL in the list
  // is refused, however valid its certificate (the README says so).
  it("control: a CA with no CRL in the list has its clients refused", async () => {
    const { adapter, url } = await listening(
      mtls({ ...base(), clientCa: [ca.cert, foreign.cert], crl }),
    );
    try {
      expect(await tlsFetch(url, ca, client)).toMatchObject({ status: 200 });
      expect(refused(await tlsFetch(url, ca, rogue))).toBe(true);
    } finally {
      await adapter.close();
    }
  });

  it("refuses a missing clientCa, rejectUnauthorized: false, ca instead of clientCa, and a per-SNI array", () => {
    expect(() => mtls({ cert: server.cert, key: server.key } as never)).toThrow(
      ConfigError,
    );
    expect(() =>
      mtls({ ...base(), rejectUnauthorized: false } as never),
    ).toThrow(/verify nothing/);
    expect(() =>
      mtls({ cert: server.cert, key: server.key, ca: ca.cert } as never),
    ).toThrow(/clientCa/);
    expect(() => mtls([base()] as never)).toThrow(ConfigError);
    expect(() => mtls({ ...base(), cert: "" })).toThrow(/cert and key/);
  });

  it("checkMtlsTls refuses the same shapes, and passes TLS that asks for no client certificate", () => {
    expect(() =>
      checkMtlsTls({
        requestCert: true,
        rejectUnauthorized: false,
        ca: ca.cert,
      }),
    ).toThrow(/verifies nothing/);
    expect(() => checkMtlsTls({ requestCert: true })).toThrow(/needs ca/);
    expect(() =>
      checkMtlsTls([{ serverName: "a", requestCert: true, ca: ca.cert }]),
    ).toThrow(/serverName/);
    expect(() =>
      checkMtlsTls({ cert: server.cert, key: server.key }),
    ).not.toThrow();
    expect(() => checkMtlsTls(mtls(base()))).not.toThrow();
  });

  it("warns about a server certificate without its intermediate, and about expiry within 30 days", () => {
    const { logger, events } = createTestLogger();
    mtls({ ...base(), clientCa: foreign.cert, logger });
    expect(events.map((e) => e.message).join("\n")).toContain(
      "no intermediate",
    );
    // control: a leaf the client CA issued itself needs no intermediate
    const same = createTestLogger();
    mtls({ ...base(), logger: same.logger });
    expect(same.events.map((e) => e.message).join("\n")).not.toContain(
      "no intermediate",
    );
    expect(events.map((e) => e.message).join("\n")).toContain(
      "expires within 30 days",
    );

    const intermediate = ca.intermediate("Issuing CA", { days: 400 });
    const leaf = intermediate.server({ name: "chained", days: 400 });
    const quiet = createTestLogger();
    const longLived = testCa({ days: 400 });
    mtls({
      cert: `${leaf.cert}${intermediate.cert}`,
      key: leaf.key,
      clientCa: longLived.cert,
      logger: quiet.logger,
    });
    longLived.cleanup();
    // control: a full chain with a long life is silent
    expect(quiet.events.map((e) => e.message)).toEqual([]);
  });
});

describe("certificateExpiry", () => {
  it("lists each certificate with its days left, soonest first", () => {
    const longer = ca.client("long", { days: 90 });
    const list = certificateExpiry([longer.cert, client.cert]);
    expect(list.map((e) => e.thumbprint)).toEqual([
      client.thumbprint,
      longer.thumbprint,
    ]);
    expect(list[0].daysLeft).toBeGreaterThanOrEqual(1);
    expect(list[0].daysLeft).toBeLessThanOrEqual(2);
    expect(list[1].daysLeft).toBeGreaterThanOrEqual(89);
    expect(
      certificateExpiry(client.cert, new Date(Date.now() + 10 * 86_400_000))[0]
        .daysLeft,
    ).toBeLessThan(0);
  });
});
