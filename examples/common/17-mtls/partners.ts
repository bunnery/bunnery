/**
 * Client certificates (mTLS) over real sockets, in the three ways a
 * certificate reaches an app. Each behaviour is asserted.
 *
 * ```bash
 * bun 17-mtls/partners.ts
 * ```
 *
 * - **Gateway mode.** A small `node:https` gateway terminates mTLS and
 *   forwards each request to the app over loopback HTTP, with the client's
 *   certificate in `X-Forwarded-Client-Cert`, as Envoy does. The app reads
 *   it with `forwardedClientCertificate({ from: "envoy", proxies: "loopback" })`
 *   and lets one partner in with `requireClientCertificate()`.
 * - **A forged header** from an address that is not the gateway is removed
 *   before any route runs.
 * - **Listener mode.** `mtls()` on the adapter's own `Bun.serve`: a client
 *   without a certificate from the CA is refused at the handshake.
 * - **The front.** `serveMtls()` hands the verified certificate itself to
 *   the app, with no proxy.
 *
 * The certificates are made at start by `testCa()`, with `openssl`, in a
 * temporary directory removed at the end; the example skips without
 * `openssl`.
 */
import { createServer } from "node:https";
import process from "node:process";
import type { TLSSocket } from "node:tls";
import { BunHttpAdapter } from "@bunnery/common";
import {
  clientCertificate,
  forwardedClientCertificate,
  mtls,
  requireClientCertificate,
  serveMtls,
} from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Client certificates (mTLS)");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH");
  process.exit(0);
}

const ca = testCa();
const foreignCa = testCa({ name: "Foreign CA" });
const server = ca.server();
const partner = ca.client("billing-api", {
  uris: ["spiffe://example.test/ns/prod/sa/billing-api"],
});
const other = ca.client("reports-api");
const stranger = foreignCa.client("stranger");

/** The app: believes the gateway's header, and lets one partner order. */
function makeApp(): BunHttpAdapter {
  const app = new BunHttpAdapter(0, { logger: () => {} });
  app.use(forwardedClientCertificate({ from: "envoy", proxies: "loopback" }));
  app.post(
    "/orders",
    requireClientCertificate({ thumbprints: [partner.thumbprint] }),
    (req, res) => {
      const cert = clientCertificate(req);
      res.json({
        source: cert?.source,
        thumbprint: cert?.thumbprint,
        uris: cert?.uris,
      });
    },
  );
  return app;
}

/* ------------------------------------------------------------------ */
step("Gateway mode: Envoy's X-Forwarded-Client-Cert");

const app = makeApp();
await app.listen(0, "127.0.0.1");
const appUrl = `http://127.0.0.1:${app.listeningPort}`;

// A gateway that verifies the client certificate and forwards it.
const gateway = createServer(
  {
    cert: server.cert,
    key: server.key,
    ca: ca.cert,
    requestCert: true,
    rejectUnauthorized: true,
  },
  (req, res) => {
    const peer = (req.socket as TLSSocket).getPeerCertificate(true);
    const pem = `-----BEGIN CERTIFICATE-----\n${peer.raw.toString("base64")}\n-----END CERTIFICATE-----\n`;
    void fetch(`${appUrl}${req.url}`, {
      method: req.method,
      headers: {
        "x-forwarded-client-cert": `Cert="${encodeURIComponent(pem)}"`,
      },
    }).then(async (answer) => {
      res.writeHead(answer.status, {
        "content-type": answer.headers.get("content-type") ?? "",
      });
      res.end(await answer.text());
    });
  },
);
await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const gatewayUrl = `https://localhost:${(gateway.address() as { port: number }).port}`;

/** POSTs /orders through `url` presenting `client`, or no certificate. */
async function order(
  url: string,
  client?: { cert: string; key: string },
): Promise<string> {
  try {
    const res = await fetch(`${url}/orders`, {
      method: "POST",
      tls: { ca: ca.cert, ...client },
      keepalive: false,
    });
    return `${res.status} ${await res.text()}`;
  } catch {
    return "refused at the handshake";
  }
}

const accepted = await order(gatewayUrl, partner);
show("the partner, through the gateway", accepted);
check("the partner's order is accepted", accepted.startsWith("200"), accepted);
check(
  "its thumbprint reaches the handler",
  accepted.includes(partner.thumbprint),
  accepted,
);
check(
  "and its SPIFFE ID",
  accepted.includes("spiffe://example.test/ns/prod/sa/billing-api"),
  accepted,
);

const unknown = await order(gatewayUrl, other);
show("another client of the same CA", unknown);
check(
  "is not the partner: 401 client-certificate-unknown",
  unknown.startsWith("401") && unknown.includes("client-certificate-unknown"),
  unknown,
);

const foreign = await order(gatewayUrl, stranger);
checkEqual(
  "a certificate from another CA never passes the gateway",
  foreign,
  "refused at the handshake",
);

/* ------------------------------------------------------------------ */
step("A forged header from outside the gateway is removed");

const forged = await app.fetch("/orders", {
  method: "POST",
  remoteAddress: "198.51.100.9",
  headers: { "x-forwarded-client-cert": `Hash=${"a".repeat(64)}` },
});
const forgedBody = (await forged.json()) as { code?: string };
checkEqual("answers 401", forged.status, 401);
checkEqual(
  "as if no certificate came",
  forgedBody.code,
  "client-certificate-required",
);

gateway.close();
await app.close();

/* ------------------------------------------------------------------ */
step("Listener mode: mtls() on Bun.serve itself");

const direct = new BunHttpAdapter(0, {
  logger: () => {},
  server: {
    tls: mtls({
      cert: server.cert,
      key: server.key,
      clientCa: ca.cert,
      logger: () => {},
    }),
  },
});
direct.get("/whoami", (req, res) => res.json(clientCertificate(req) ?? null));
await direct.listen(0, "127.0.0.1");
const directUrl = `https://localhost:${direct.listeningPort}`;

const listener = await fetch(`${directUrl}/whoami`, {
  tls: { ca: ca.cert, cert: partner.cert, key: partner.key },
  keepalive: false,
});
const seen = (await listener.json()) as {
  source?: string;
  thumbprint?: string;
};
show("what the handler sees", seen);
checkEqual("verified by the listener", seen.source, "listener");
checkEqual("which certificate is not known", seen.thumbprint, undefined);

let withoutCertificate = "answered";
try {
  await fetch(`${directUrl}/whoami`, {
    tls: { ca: ca.cert },
    keepalive: false,
  });
} catch {
  withoutCertificate = "refused";
}
checkEqual(
  "no certificate: refused at the handshake",
  withoutCertificate,
  "refused",
);
await direct.close();

/* ------------------------------------------------------------------ */
step("serveMtls(): the certificate itself, with no proxy");

const fronted = makeApp();
const front = await serveMtls(fronted, {
  port: 0,
  hostname: "127.0.0.1",
  tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
  logger: () => {},
});
const viaFront = await order(`https://localhost:${front.port}`, partner);
show("the partner, through the front", viaFront);
check("the order is accepted", viaFront.startsWith("200"), viaFront);
check('the source is "front"', viaFront.includes('"source":"front"'), viaFront);
await front.close();

ca.cleanup();
foreignCa.cleanup();
summary();
