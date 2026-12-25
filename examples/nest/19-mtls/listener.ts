/**
 * `mtls()` on the Nest adapter's own listener, with real handshakes from
 * `testCa()`, and `rotateListener()` moving it to a new client CA on the same
 * port.
 *
 * ```bash
 * bun 19-mtls/listener.ts   # from examples/nest
 * ```
 *
 * - A client without a certificate from the CA is refused at the handshake,
 *   before Nest sees anything.
 * - A request that got through reads as `{ source: "listener" }` with no
 *   thumbprint: `Bun.serve` verifies the certificate but does not say which
 *   one it was. So `@UseGuards(ClientCertificateGuard)` lets it through, and a
 *   guard with `uris` refuses it as `client-certificate-unknown`. Use this
 *   mode when the CA itself is the identity.
 * - `rotateListener(adapter, tls)` needs `server: { reusePort: true }`: it
 *   binds a second listener with the new TLS on the same port, then stops the
 *   old one. On macOS and Windows Bun ignores `reusePort`, and the example
 *   skips that step there.
 * - The certificates are made with `openssl`; the example skips without it.
 */
import process from "node:process";
import { mtls, rotateListener } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { BunHttpAdapter } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { BILLING_URI } from "./modules/partners/partners.constants";
import { PartnersModule } from "./modules/partners/partners.module";
import "reflect-metadata";

title("mtls() on the Nest adapter's listener");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH");
  process.exit(0);
}

const oldCa = testCa({ name: "Clients CA 2026" });
const newCa = testCa({ name: "Clients CA 2027" });
const server = oldCa.server();
const billing = oldCa.client("billing-api", { uris: [BILLING_URI] });
const renewed = newCa.client("billing-api", { uris: [BILLING_URI] });

@Module({ imports: [PartnersModule] })
class AppModule {}

const adapter = new BunHttpAdapter(0, {
  server: {
    reusePort: true,
    tls: mtls({
      cert: server.cert,
      key: server.key,
      clientCa: oldCa.cert,
      logger: () => {},
    }),
  },
});
const app = await NestFactory.create(AppModule, adapter, {
  logger: false,
  abortOnError: false,
});
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(0, "127.0.0.1");
const port = adapter.listeningPort;

/** Calls `path` over TLS as the holder of `certificate`; answers `"<status> <code or body>"`, or `"refused at the handshake"`. */
async function call(
  path: string,
  certificate?: { cert: string; key: string },
  method = "GET",
): Promise<string> {
  try {
    const res = await fetch(`https://localhost:${port}${path}`, {
      method,
      keepalive: false,
      tls: { ca: oldCa.cert, ...certificate },
    });
    const body = (await res.json()) as { code?: string };
    return `${res.status} ${body.code ?? JSON.stringify(body)}`;
  } catch {
    return "refused at the handshake";
  }
}

try {
  /* ---------------------------------------------------------------- */
  step("A client of the CA, and one without a certificate");

  checkEqual(
    "the partner, with @UseGuards(ClientCertificateGuard)",
    await call("/partner/any", billing),
    '200 {"source":"listener"}',
  );
  checkEqual(
    "what the app believes: verified by the listener, which one unknown",
    await call("/partner/whoami", billing),
    '200 {"believed":{"source":"listener","thumbprint":null}}',
  );
  checkEqual(
    "a guard with uris cannot tell who it is",
    await call("/partner/orders", billing, "POST"),
    "401 client-certificate-unknown",
  );
  checkEqual(
    "no certificate",
    await call("/partner/any"),
    "refused at the handshake",
  );
  checkEqual(
    "a certificate of another CA",
    await call("/partner/any", renewed),
    "refused at the handshake",
  );

  /* ---------------------------------------------------------------- */
  step("rotateListener(): the new client CA, on the same port");

  if (process.platform !== "linux") {
    console.log("skipped: Bun honours reusePort on Linux only");
  } else {
    await rotateListener(
      adapter,
      mtls({
        cert: server.cert,
        key: server.key,
        clientCa: newCa.cert,
        logger: () => {},
      }),
    );
    show("the port after the rotation", adapter.listeningPort);
    checkEqual("the same port", adapter.listeningPort, port);
    checkEqual(
      "the renewed certificate passes",
      await call("/partner/any", renewed),
      '200 {"source":"listener"}',
    );
    checkEqual(
      "the old CA's certificate is refused",
      await call("/partner/any", billing),
      "refused at the handshake",
    );
  }
  check(
    "the app still answers after it",
    (
      await call(
        "/partner/any",
        process.platform === "linux" ? renewed : billing,
      )
    ).startsWith("200"),
  );
} finally {
  await app.close();
  oldCa.cleanup();
  newCa.cleanup();
}

summary();
