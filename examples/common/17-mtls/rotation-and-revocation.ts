/**
 * Keeping client certificates current: revoking one with a CRL, rotating
 * the server's certificate and client CA without a restart, allowing a
 * partner's next certificate beside its current one, and checking expiry.
 *
 * ```bash
 * bun 17-mtls/rotation-and-revocation.ts
 * ```
 *
 * - `testCa().revoke(cert)` writes a CRL. Given to `serveMtls()` (or
 *   `mtls()`) as `crl`, the revoked client is refused at the handshake.
 * - `serveMtls()`'s `reload(tls)` swaps the certificate, client CA and CRL
 *   in place: new connections use them, on any platform.
 * - `rotateListener(adapter, tls)` binds a second `Bun.serve` listener on
 *   the same port with the new TLS, then drains and closes the old one. It
 *   needs `reusePort: true`, which Linux supports; elsewhere it throws and
 *   the old listener keeps serving.
 * - `requireClientCertificate({ thumbprints })` takes a list, two during a
 *   rotation, or a function the app's registry answers, read on every
 *   request: deleting a thumbprint revokes it on the next one.
 * - `certificateExpiry(pem)` lists each certificate's `validTo` and
 *   `daysLeft`, soonest first, for a health check.
 * - The certificates are made at start by `testCa()`, with `openssl`; the
 *   example skips without it. `serveMtls()` needs Bun 1.5.0 or later.
 */
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import {
  certificateExpiry,
  clientCertificate,
  mtls,
  requireClientCertificate,
  rotateListener,
  serveMtls,
} from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Client certificates: revocation, rotation and expiry");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH");
  process.exit(0);
}

const ca = testCa();
const nextCa = testCa({ name: "Next client CA" });
const server = ca.server();
const partner = ca.client("billing-api");
const leaver = ca.client("old-contractor");
const nextPartner = nextCa.client("billing-api-next");

/** GETs /whoami at `origin` presenting `client`: its thumbprint, a status, or a refusal. */
async function whoami(
  origin: string,
  client: { cert: string; key: string },
): Promise<string> {
  try {
    const res = await fetch(`${origin}/whoami`, {
      tls: { ca: ca.cert, cert: client.cert, key: client.key },
      keepalive: false,
    });
    const text = await res.text();
    return res.status === 200 ? text : `${res.status}`;
  } catch {
    return "refused at the handshake";
  }
}

/* ------------------------------------------------------------------ */
step("A CRL revokes a certificate at the handshake");

const app = new BunHttpAdapter(0, { logger: () => {} });
app.get("/whoami", (req, res) => {
  res.send(clientCertificate(req)?.thumbprint ?? "none");
});
const front = await serveMtls(app, {
  port: 0,
  tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
  logger: () => {},
});
const origin = `https://localhost:${front.port}`;
checkEqual(
  "before: the contractor is let in",
  await whoami(origin, leaver),
  leaver.thumbprint,
);
const crl = ca.revoke(leaver);
front.reload({
  cert: server.cert,
  key: server.key,
  clientCa: ca.cert,
  crl,
});
checkEqual(
  "after reload({ …, crl }): refused",
  await whoami(origin, leaver),
  "refused at the handshake",
);
checkEqual(
  "the partner is not affected",
  await whoami(origin, partner),
  partner.thumbprint,
);

/* ------------------------------------------------------------------ */
step("reload() swaps the client CA in place");

await front.close();
const moving = await serveMtls(app, {
  port: 0,
  tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
  logger: () => {},
});
const movingOrigin = `https://localhost:${moving.port}`;
checkEqual(
  "a client of the next CA: refused today",
  await whoami(movingOrigin, nextPartner),
  "refused at the handshake",
);
moving.reload({
  cert: server.cert,
  key: server.key,
  clientCa: [ca.cert, nextCa.cert],
});
checkEqual(
  "both CAs during the move: the next CA's client is let in",
  await whoami(movingOrigin, nextPartner),
  nextPartner.thumbprint,
);
checkEqual(
  "and today's partner still is",
  await whoami(movingOrigin, partner),
  partner.thumbprint,
);
moving.reload({ cert: server.cert, key: server.key, clientCa: nextCa.cert });
checkEqual(
  "the old CA dropped: today's partner is refused",
  await whoami(movingOrigin, partner),
  "refused at the handshake",
);
await moving.close();

/* ------------------------------------------------------------------ */
step("thumbprints: two during a rotation, or a registry read per request");

const registry = new Set([partner.thumbprint, nextPartner.thumbprint]);
const gated = new BunHttpAdapter(0, { logger: () => {} });
gated.get(
  "/whoami",
  requireClientCertificate({ thumbprints: () => [...registry] }),
  (req, res) => {
    res.send(clientCertificate(req)?.thumbprint ?? "none");
  },
);
const gatedFront = await serveMtls(gated, {
  port: 0,
  tls: {
    cert: server.cert,
    key: server.key,
    clientCa: [ca.cert, nextCa.cert],
  },
  logger: () => {},
});
const gatedOrigin = `https://localhost:${gatedFront.port}`;
checkEqual(
  "the current certificate passes",
  await whoami(gatedOrigin, partner),
  partner.thumbprint,
);
checkEqual(
  "so does the next one",
  await whoami(gatedOrigin, nextPartner),
  nextPartner.thumbprint,
);
registry.delete(partner.thumbprint);
checkEqual(
  "once the old one is deleted from the registry: 401, on the next request",
  await whoami(gatedOrigin, partner),
  "401",
);
await gatedFront.close();

/* ------------------------------------------------------------------ */
step("rotateListener() — a new Bun.serve listener on the same port");

if (process.platform === "linux") {
  const renewed = ca.server({ name: "localhost-renewed" });
  const listener = new BunHttpAdapter(0, {
    logger: () => {},
    server: {
      reusePort: true,
      tls: mtls({
        cert: server.cert,
        key: server.key,
        clientCa: ca.cert,
        logger: () => {},
      }),
    },
  });
  listener.get("/whoami", (_req, res) => res.send("listener"));
  await listener.listen(0, "127.0.0.1");
  const port = listener.listeningPort;
  const listenerOrigin = `https://localhost:${port}`;
  checkEqual(
    "before: answered",
    await whoami(listenerOrigin, partner),
    "listener",
  );
  checkEqual(
    "the next CA's client is refused",
    await whoami(listenerOrigin, nextPartner),
    "refused at the handshake",
  );
  await rotateListener(
    listener,
    mtls({
      cert: renewed.cert,
      key: renewed.key,
      clientCa: [ca.cert, nextCa.cert],
      logger: () => {},
    }),
  );
  checkEqual("the same port", listener.listeningPort, port);
  checkEqual(
    "after: the next CA's client is let in",
    await whoami(listenerOrigin, nextPartner),
    "listener",
  );
  await listener.close();
} else {
  show("rotateListener()", "skipped: reusePort needs Linux");
}

/* ------------------------------------------------------------------ */
step("certificateExpiry() — for a health check");

const expiry = certificateExpiry(`${server.cert}\n${ca.cert}`);
show("certificateExpiry(server + CA)", expiry);
checkEqual("one entry per certificate", expiry.length, 2);
check(
  "soonest first",
  (expiry[0]?.daysLeft ?? 0) <= (expiry[1]?.daysLeft ?? 0),
);
check(
  "each with a date and the days left",
  expiry.every((each) => each.validTo instanceof Date && each.daysLeft > 0),
);

ca.cleanup();
nextCa.cleanup();
summary();
