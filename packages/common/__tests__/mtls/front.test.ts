/**
 * `serveMtls()`: the `node:https` front that verifies client certificates and
 * hands each request to the router with the certificate attached, and
 * `rotateListener()`, which replaces a `Bun.serve` listener's TLS.
 */
import { connect } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../../lib/BunHttpAdapter";
import { BunRouter } from "../../lib/BunRouter";
import { ConfigError } from "../../lib/errors";
import { noopLogger } from "../../lib/logging";
import {
  clientCertificate,
  mtls,
  rotateListener,
  serveMtls,
} from "../../lib/mtls/index";
import { frontSupported } from "../../lib/mtls/front";
import { testCa } from "../../lib/mtls/testing";
import type { IssuedCertificate, TestCa } from "../../lib/mtls/testing";
import { refused, tlsFetch } from "./helpers";

let ca: TestCa;
let other: TestCa;
let server: IssuedCertificate;
let client: IssuedCertificate;
let stranger: IssuedCertificate;
beforeAll(() => {
  ca = testCa();
  other = testCa({ name: "Next CA" });
  server = ca.server();
  client = ca.client("billing-api", {
    uris: ["spiffe://example.test/billing-api"],
  });
  stranger = other.client("orders-api");
});
afterAll(() => {
  ca.cleanup();
  other.cleanup();
});

/** A router that answers what the handler saw. */
function router() {
  const r = new BunRouter();
  r.all("/who", async (req, res) => {
    const c = clientCertificate(req);
    res.setHeader("set-cookie", ["a=1", "b=2"]);
    res.json({
      source: c?.source ?? null,
      thumbprint: c?.thumbprint ?? null,
      uris: c?.uris ?? null,
      ip: req.ip,
      spoofed: req.getHeader("x-client-cert"),
      body: req.method === "POST" ? req.body : null,
    });
  });
  return r;
}

const FRONT = frontSupported(Bun.version);

describe.if(!FRONT)("serveMtls on a Bun without the peer certificate", () => {
  it("refuses to start", async () => {
    await expect(
      serveMtls(router(), {
        port: 0,
        tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
        logger: noopLogger,
      }),
    ).rejects.toThrow(/does not report the client certificate/);
  });
});

describe("frontSupported", () => {
  it("knows which Bun releases report the peer certificate", () => {
    expect(frontSupported("1.4.4")).toBe(false);
    expect(frontSupported("1.4.2")).toBe(false);
    expect(frontSupported("1.4.5")).toBe(false);
    expect(frontSupported("1.5.0")).toBe(true);
    expect(frontSupported("2.0.0")).toBe(true);
  });
});

describe.if(FRONT)("serveMtls", () => {
  it("hands the verified certificate and the peer address to the router", async () => {
    const front = await serveMtls(router(), {
      port: 0,
      tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
      logger: noopLogger,
    });
    try {
      const outcome = await tlsFetch(`${front.url.origin}/who`, ca, client, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-client-cert": "forged",
        },
        body: JSON.stringify({ hello: "world" }),
      });
      expect(outcome).toMatchObject({ status: 200 });
      expect(JSON.parse((outcome as { body: string }).body)).toEqual({
        source: "front",
        thumbprint: client.thumbprint,
        uris: ["spiffe://example.test/billing-api"],
        ip: "127.0.0.1",
        spoofed: "forged", // a header is only a header: the identity travels apart from it
        body: { hello: "world" },
      });
      expect(refused(await tlsFetch(`${front.url.origin}/who`, ca))).toBe(true);
      expect(
        refused(await tlsFetch(`${front.url.origin}/who`, ca, stranger)),
      ).toBe(true);
    } finally {
      await front.close();
    }
  });

  it('mode "request" lets an anonymous client reach the route, which sees no certificate', async () => {
    const front = await serveMtls(router(), {
      port: 0,
      tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
      mode: "request",
      logger: noopLogger,
    });
    try {
      const anonymous = await tlsFetch(`${front.url.origin}/who`, ca);
      expect(JSON.parse((anonymous as { body: string }).body)).toMatchObject({
        source: null,
        thumbprint: null,
      });
      const foreign = await tlsFetch(`${front.url.origin}/who`, ca, stranger);
      expect(JSON.parse((foreign as { body: string }).body)).toMatchObject({
        source: null,
      });
      const known = await tlsFetch(`${front.url.origin}/who`, ca, client);
      expect(JSON.parse((known as { body: string }).body)).toMatchObject({
        source: "front",
        thumbprint: client.thumbprint,
      });
    } finally {
      await front.close();
    }
  });

  it("answers a WebSocket upgrade with 501", async () => {
    const front = await serveMtls(router(), {
      port: 0,
      tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
      logger: noopLogger,
    });
    try {
      const text = await new Promise<string>((resolve, reject) => {
        const socket = connect(
          {
            host: "127.0.0.1",
            port: front.port,
            ca: ca.cert,
            cert: client.cert,
            key: client.key,
            servername: "localhost",
          },
          () => {
            socket.write(
              "GET /who HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
            );
          },
        );
        let data = "";
        socket.on("data", (chunk: Uint8Array) => (data += String(chunk)));
        socket.on("end", () => resolve(data));
        socket.on("close", () => resolve(data));
        socket.on("error", reject);
      });
      expect(text).toStartWith("HTTP/1.1 501");
    } finally {
      await front.close();
    }
  });

  it("reload() swaps the trusted client CA in place", async () => {
    const front = await serveMtls(router(), {
      port: 0,
      tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
      logger: noopLogger,
    });
    try {
      expect(
        refused(await tlsFetch(`${front.url.origin}/who`, ca, stranger)),
      ).toBe(true);
      front.reload({
        cert: server.cert,
        key: server.key,
        clientCa: other.cert,
      });
      expect(
        await tlsFetch(`${front.url.origin}/who`, ca, stranger),
      ).toMatchObject({ status: 200 });
      expect(
        refused(await tlsFetch(`${front.url.origin}/who`, ca, client)),
      ).toBe(true);
    } finally {
      await front.close();
    }
  });

  // Two client CAs, each with its CRL: node:https reads only the first CRL
  // of one string, so each is handed to it on its own, whether they came as
  // a list or as one PEM text holding both.
  it("checks every CA's CRL, given as a list or as one PEM text", async () => {
    const revokedHere = ca.client("revoked-here");
    const revokedThere = other.client("revoked-there");
    const crlHere = ca.revoke(revokedHere);
    const crlThere = other.revoke(revokedThere);
    for (const crl of [[crlHere, crlThere], `${crlHere}\n${crlThere}`]) {
      const front = await serveMtls(router(), {
        port: 0,
        tls: {
          cert: server.cert,
          key: server.key,
          clientCa: [ca.cert, other.cert],
          crl,
        },
        logger: noopLogger,
      });
      try {
        const who = `${front.url.origin}/who`;
        expect(await tlsFetch(who, ca, client)).toMatchObject({ status: 200 });
        expect(await tlsFetch(who, ca, stranger)).toMatchObject({
          status: 200,
        });
        expect(refused(await tlsFetch(who, ca, revokedHere))).toBe(true);
        expect(refused(await tlsFetch(who, ca, revokedThere))).toBe(true);
      } finally {
        await front.close();
      }
    }
  });

  // OpenSSL's rule with a CRL set: a client whose CA has no CRL in the list
  // is refused, however valid its certificate (the README says so).
  it("control: a CA with no CRL in the list has its clients refused", async () => {
    const crlHere = ca.revoke(ca.client("revoked-only-here"));
    const front = await serveMtls(router(), {
      port: 0,
      tls: {
        cert: server.cert,
        key: server.key,
        clientCa: [ca.cert, other.cert],
        crl: crlHere,
      },
      logger: noopLogger,
    });
    try {
      const who = `${front.url.origin}/who`;
      expect(await tlsFetch(who, ca, client)).toMatchObject({ status: 200 });
      expect(refused(await tlsFetch(who, ca, stranger))).toBe(true);
    } finally {
      await front.close();
    }
  });

  it("refuses what mtls() refuses, a target without fetch, and a bad mode", async () => {
    await expect(
      serveMtls(router(), {
        port: 0,
        tls: { cert: server.cert, key: server.key } as never,
      }),
    ).rejects.toThrow(ConfigError);
    await expect(
      serveMtls({} as never, {
        port: 0,
        tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
      }),
    ).rejects.toThrow(/fetch/);
    await expect(
      serveMtls(router(), {
        port: 0,
        tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
        mode: "optional" as never,
      }),
    ).rejects.toThrow(/mode/);
  });
});

describe("rotateListener", () => {
  it("replaces the listener's client CA without a restart", async () => {
    const adapter = new BunHttpAdapter(0, {
      server: {
        reusePort: true,
        tls: mtls({
          cert: server.cert,
          key: server.key,
          clientCa: ca.cert,
          logger: noopLogger,
        }),
      },
    });
    adapter.get("/who", (req, res) =>
      res.json(clientCertificate(req)?.source ?? null),
    );
    await adapter.listen(0);
    const url = `https://127.0.0.1:${adapter.getBunServer()!.port}/who`;
    try {
      expect(await tlsFetch(url, ca, client)).toEqual({
        status: 200,
        body: '"listener"',
      });
      expect(refused(await tlsFetch(url, ca, stranger))).toBe(true);
      await rotateListener(
        adapter,
        mtls({
          cert: server.cert,
          key: server.key,
          clientCa: other.cert,
          logger: noopLogger,
        }),
      );
      expect(await tlsFetch(url, ca, stranger)).toEqual({
        status: 200,
        body: '"listener"',
      });
      expect(refused(await tlsFetch(url, ca, client))).toBe(true);
    } finally {
      await adapter.close();
    }
  });

  it("ends a stream still open on the old listener once its drain time is up", async () => {
    const adapter = new BunHttpAdapter(0, {
      closeDrainTimeout: 100,
      server: {
        reusePort: true,
        tls: mtls({
          cert: server.cert,
          key: server.key,
          clientCa: ca.cert,
          logger: noopLogger,
        }),
      },
    });
    adapter.get("/stream", (_req, res) => {
      res.write("open");
    });
    await adapter.listen(0);
    const url = `https://127.0.0.1:${adapter.getBunServer()!.port}/stream`;
    try {
      const response = await fetch(url, {
        tls: {
          ca: ca.cert,
          cert: client.cert,
          key: client.key,
          serverName: "localhost",
        },
      });
      const reader = response.body!.getReader();
      await reader.read();
      const started = performance.now();
      await rotateListener(
        adapter,
        mtls({
          cert: server.cert,
          key: server.key,
          clientCa: other.cert,
          logger: noopLogger,
        }),
      );
      // the rotation waited for the drain cap, not for the endless stream
      expect(performance.now() - started).toBeLessThan(5_000);
      let ended = false;
      try {
        while (!(await reader.read()).done);
        ended = true;
      } catch {
        ended = true;
      }
      expect(ended).toBe(true);
    } finally {
      await adapter.close();
    }
  });

  it("control: without reusePort it refuses, and the old listener keeps serving", async () => {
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
    adapter.get("/who", (_req, res) => res.end("ok"));
    await adapter.listen(0);
    const url = `https://127.0.0.1:${adapter.getBunServer()!.port}/who`;
    try {
      await expect(
        rotateListener(
          adapter,
          mtls({
            cert: server.cert,
            key: server.key,
            clientCa: other.cert,
            logger: noopLogger,
          }),
        ),
      ).rejects.toThrow(/reusePort/);
      expect(await tlsFetch(url, ca, client)).toEqual({
        status: 200,
        body: "ok",
      });
    } finally {
      await adapter.close();
    }
  });

  it("refuses an adapter that is not listening, something that is not an adapter, and TLS that verifies nothing", async () => {
    const idle = new BunHttpAdapter(0, { server: { reusePort: true } });
    await expect(
      rotateListener(
        idle,
        mtls({
          cert: server.cert,
          key: server.key,
          clientCa: ca.cert,
          logger: noopLogger,
        }),
      ),
    ).rejects.toThrow(/not listening/);
    await expect(rotateListener({} as never, {})).rejects.toThrow(
      /cannot replace/,
    );
    await expect(
      rotateListener(idle, {
        requestCert: true,
        rejectUnauthorized: false,
        ca: ca.cert,
      }),
    ).rejects.toThrow(/verifies nothing/);
  });
});
