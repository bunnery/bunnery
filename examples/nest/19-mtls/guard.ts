/**
 * `ClientCertificateGuard` on a Nest app: by SPIFFE ID (`uris`), by a test of
 * your own (`match`), by a registry read on each request (a `thumbprints`
 * function, so a rotation needs no restart), or any believed certificate.
 *
 * ```bash
 * bun 19-mtls/guard.ts   # from examples/nest
 * ```
 *
 * - The certificates are made by `testCa()` with `openssl` (the example skips
 *   without it), and handed to the socket-free `adapter.fetch()` as
 *   `clientCertificate`, which the app reads with `source: "front"`.
 * - A refusal is `401` `application/problem+json` with `Cache-Control:
 *   no-store` and a `code`: `client-certificate-required` without one,
 *   `client-certificate-unknown` for one that matches nothing.
 * - On a gateway message the guard throws a `ConfigError` instead of letting
 *   the message through unchecked: the handler never runs.
 * - The app is in `modules/partners/`.
 */
import { X509Certificate } from "node:crypto";
import process from "node:process";
import { testCa } from "@bunnery/common/mtls/testing";
import { BunHttpAdapter } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import {
  BILLING_URI,
  REPORTS_NAME,
} from "./modules/partners/partners.constants";
import { PartnerEventsGateway } from "./modules/partners/partners.gateway";
import { PartnersModule } from "./modules/partners/partners.module";
import { PartnersRegistry } from "./modules/partners/partners.service";
import "reflect-metadata";

title("ClientCertificateGuard on a Nest app");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH");
  process.exit(0);
}

const ca = testCa();
const billing = ca.client("billing-api", { uris: [BILLING_URI] });
const reports = ca.client(REPORTS_NAME);
const newReports = ca.client(REPORTS_NAME);

@Module({ imports: [PartnersModule] })
class AppModule {}

const adapter = new BunHttpAdapter(0);
/** What the app logged as an error, to see the gateway's refusal. */
const logged: string[] = [];
const quiet = () => undefined;
const app = await NestFactory.create(AppModule, adapter, {
  logger: {
    log: quiet,
    warn: quiet,
    debug: quiet,
    verbose: quiet,
    error: (...parts: unknown[]) =>
      void logged.push(
        parts
          .map((part) =>
            part instanceof Error
              ? `${part.name}: ${part.message}`
              : String(part),
          )
          .join(" "),
      ),
  },
});
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(0, "127.0.0.1");

/** Calls `path` as the holder of `certificate`; answers the status and the body. */
async function call(
  path: string,
  certificate?: { cert: string },
  method = "GET",
): Promise<{
  status: number;
  body: Record<string, unknown> | null;
  res: Response;
}> {
  const res = await adapter.fetch(path, {
    method,
    ...(certificate === undefined
      ? {}
      : { clientCertificate: new X509Certificate(certificate.cert) }),
  });
  return {
    status: res.status,
    body: (await res.clone().json()) as Record<string, unknown> | null,
    res,
  };
}

try {
  /* ---------------------------------------------------------------- */
  step("uris: the billing partner by its SPIFFE ID");

  checkEqual(
    "billing-api orders",
    (await call("/partner/orders", billing, "POST")).body,
    { from: BILLING_URI },
  );
  const unknown = await call("/partner/orders", reports, "POST");
  checkEqual(
    "reports-api is refused as unknown",
    [unknown.status, unknown.body?.code],
    [401, "client-certificate-unknown"],
  );
  const none = await call("/partner/orders", undefined, "POST");
  checkEqual(
    "no certificate is refused as required",
    [none.status, none.body?.code],
    [401, "client-certificate-required"],
  );
  checkEqual(
    "a problem document, never cached",
    [
      none.res.headers.get("content-type")?.split(";")[0],
      none.res.headers.get("cache-control"),
    ],
    ["application/problem+json", "no-store"],
  );

  /* ---------------------------------------------------------------- */
  step("match: a test of the app's own, here the subject's common name");

  const byName = await call("/partner/reports", reports);
  check(
    "reports-api passes",
    byName.status === 200 &&
      String(byName.body?.subject).includes(`CN=${REPORTS_NAME}`),
    byName.body,
  );
  checkEqual(
    "billing-api does not",
    (await call("/partner/reports", billing)).body?.code,
    "client-certificate-unknown",
  );

  /* ---------------------------------------------------------------- */
  step("thumbprints as a function: a registry read on each request");

  const registry = app.get(PartnersRegistry);
  registry.set([reports.thumbprint]);
  checkEqual(
    "the listed certificate passes",
    (await call("/partner/registered", reports)).body,
    {
      thumbprint: reports.thumbprint,
    },
  );
  checkEqual(
    "its replacement is not listed yet",
    (await call("/partner/registered", newReports)).status,
    401,
  );

  registry.set([reports.thumbprint, newReports.thumbprint]);
  checkEqual(
    "during the rotation both pass",
    [
      (await call("/partner/registered", reports)).status,
      (await call("/partner/registered", newReports)).status,
    ],
    [200, 200],
  );
  registry.set([newReports.thumbprint]);
  checkEqual(
    "after it, only the new one: no restart",
    [
      (await call("/partner/registered", reports)).status,
      (await call("/partner/registered", newReports)).status,
    ],
    [401, 200],
  );
  show("times the guard read the registry", registry.asked);

  /* ---------------------------------------------------------------- */
  step("@UseGuards(ClientCertificateGuard): any believed certificate");

  checkEqual(
    "a certificate the app was handed",
    (await call("/partner/any", billing)).body,
    { source: "front" },
  );
  checkEqual(
    "none",
    (await call("/partner/any")).body?.code,
    "client-certificate-required",
  );
  checkEqual(
    "unguarded, the app believes nothing",
    (await call("/partner/whoami")).body,
    { believed: null },
  );

  /* ---------------------------------------------------------------- */
  step("On a gateway message: a ConfigError, the handler never runs");

  const socket = new WebSocket(
    `ws://127.0.0.1:${adapter.listeningPort}/partner-events`,
  );
  const frames: string[] = [];
  socket.addEventListener(
    "message",
    (event) => void frames.push(String(event.data)),
  );
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.send(JSON.stringify({ type: 2, namespace: "/", data: ["order", {}] }));
  const gateway = app.get(PartnerEventsGateway);
  await waitFor(
    "an answer, or the handler",
    () => frames.length > 0 || gateway.ran > 0,
  );
  show("what the client got", frames[0]);
  check(
    "an exception, not an answer",
    frames[0]?.includes("exception") === true &&
      !frames[0].includes("accepted"),
    frames[0],
  );
  checkEqual("the handler did not run", gateway.ran, 0);
  await waitFor("the log line", () => logged.length > 0);
  show("what the app logged", logged[0]);
  check(
    "the app logged the guard's ConfigError",
    logged.some((line) => line.includes("ConfigError")),
    logged,
  );
  socket.close();
} finally {
  await app.close();
  ca.cleanup();
}

summary();
