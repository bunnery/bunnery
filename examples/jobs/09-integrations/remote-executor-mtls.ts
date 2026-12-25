/**
 * A remote executor behind mutual TLS: `createRemoteExecutor()` served by
 * `Bun.serve` with `mtls()` from `@bunnery/common/mtls`, so only a caller
 * holding a certificate from your client CA completes the TLS handshake,
 * before the protocol's own signature is even read.
 *
 * ```bash
 * bun 09-integrations/remote-executor-mtls.ts
 * ```
 *
 * The certificates come from `testCa()` (`@bunnery/common/mtls/testing`), a
 * throwaway CA made with the `openssl` command and removed on exit; without
 * `openssl` the example skips. In production the server certificate, its key
 * and the client CA come from your own CA or secret store, and the caller
 * presents its client certificate with `fetch`'s `tls` option.
 *
 * What it checks: a caller with the client certificate gets the signed
 * handshake; one with no certificate, or with a certificate from another CA,
 * is refused at the handshake, and the executor never sees the request.
 */
import process from "node:process";
import { mtls } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { createRemoteExecutor, signEnvelope } from "@bunnery/jobs/remote";
import { check, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

if (Bun.which("openssl") === null) {
  console.log("skipped: needs the openssl command, to make test certificates");
  process.exit(0);
}

/** The shared secret the protocol signs with. An example value, never a real one. */
const SECRET = "example-remote-secret-not-a-real-one-0123456789";

title("A remote executor behind mutual TLS");

const ca = testCa({ name: "Example client CA" });
const foreign = testCa({ name: "Some other CA" });
const serverCert = ca.server();
const gateway = ca.client("jobs-gateway");
const stranger = foreign.client("jobs-gateway");

let seen = 0;
const executor = createRemoteExecutor({
  secret: SECRET,
  name: "resize-service",
  handlers: { "resize-image": async () => ({ ok: true }) },
});

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  // The client CA verifies the caller; a caller without its certificate is
  // refused before `fetch` runs.
  tls: mtls({ cert: serverCert.cert, key: serverCert.key, clientCa: ca.cert }),
  fetch: (request) => {
    seen++;
    return executor(request);
  },
});
const url = `https://localhost:${server.port}/`;

/** A signed handshake request, as a gateway sends one. */
async function handshake(): Promise<Request> {
  const id = `hs_${crypto.randomUUID()}`;
  return new Request(url, {
    headers: {
      "bun-jobs-id": id,
      "bun-jobs-signature": await signEnvelope(null, {
        direction: "request",
        secret: SECRET,
        id,
      }),
    },
  });
}

/** Sends `request` with these TLS settings; the status, or the error's code. */
async function send(tls: Record<string, string>): Promise<number | string> {
  try {
    const response = await fetch(await handshake(), { tls });
    await response.arrayBuffer();
    return response.status;
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
}

try {
  step("the gateway, with its client certificate");
  const ok = await fetch(await handshake(), {
    tls: { ca: ca.cert, cert: gateway.cert, key: gateway.key },
  });
  const body = (await ok.json()) as { authenticated?: boolean; name?: string };
  show("status", ok.status);
  show("handshake", { authenticated: body.authenticated, name: body.name });
  check("a caller with the client certificate is answered", ok.status === 200);
  check(
    "and its signed handshake is authenticated",
    body.authenticated === true && body.name === "resize-service",
    body,
  );

  step("a caller with no client certificate");
  const before = seen;
  const none = await send({ ca: ca.cert });
  show("result", none);
  check("is refused at the handshake", typeof none === "string", none);

  step("a caller whose certificate another CA issued");
  const other = await send({
    ca: ca.cert,
    cert: stranger.cert,
    key: stranger.key,
  });
  show("result", other);
  check("is refused at the handshake", typeof other === "string", other);
  check("the executor never saw either request", seen === before, {
    seen,
    before,
  });
} finally {
  await server.stop(true);
  ca.cleanup();
  foreign.cleanup();
}

summary();
