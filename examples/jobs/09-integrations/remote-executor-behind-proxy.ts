/**
 * A remote executor behind a platform that ends TLS before your process (a
 * load balancer, a PaaS edge): the platform verifies the caller's client
 * certificate and forwards it in a header, which
 * `forwardedClientCertificate()` reads, and only from that platform. And the
 * caller's side of a private CA: `withRoots()`.
 *
 * ```bash
 * bun 09-integrations/remote-executor-behind-proxy.ts
 * ```
 *
 * - **Mount the executor where the body is untouched**: a
 *   `BunHttpAdapter` with `parseBody: false`, handing `req.request` on.
 * - **`forwardedClientCertificate({ from, proxies, verify })`** reads the
 *   header only from a peer in `proxies`; from any other it removes it, so a
 *   caller cannot forge one. `verify: { ca }` checks the chain here as well,
 *   and a certificate another CA issued answers `400`.
 * - **`clientCertificate(req)`** then says which certificate called: here the
 *   route lets through one thumbprint, the gateway's, and answers `403` to
 *   anything else, before the executor reads the request.
 * - **`withRoots(pem)`** is the public roots plus your CA, for `fetch`'s
 *   `tls.ca`: the executor's private certificate verifies, and public sites
 *   still do (a bare `tls.ca` would replace the roots).
 *
 * The certificates come from `testCa()` (`@bunnery/common/mtls/testing`),
 * made with the `openssl` command and removed on exit; without `openssl`
 * the example skips.
 */
import { Buffer } from "node:buffer";
import { X509Certificate } from "node:crypto";
import process from "node:process";
import { rootCertificates } from "node:tls";
import { BunHttpAdapter } from "@bunnery/common";
import {
  clientCertificate,
  forwardedClientCertificate,
  mtls,
  withRoots,
} from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { createRemoteExecutor, signEnvelope } from "@bunnery/jobs/remote";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

if (Bun.which("openssl") === null) {
  console.log("skipped: needs the openssl command, to make test certificates");
  process.exit(0);
}

/** The shared secret the protocol signs with. An example value, never a real one. */
const SECRET = "example-remote-secret-not-a-real-one-0004";
/** The platform's address, as the executor's process sees the connection. */
const PLATFORM = "10.0.0.4";

title("A remote executor behind a TLS-ending platform");

const ca = testCa({ name: "Example client CA" });
const foreign = testCa({ name: "Some other CA" });
const gateway = ca.client("jobs-gateway");
const other = ca.client("reporting-service");
const stranger = foreign.client("jobs-gateway");

/** A certificate as RFC 9440's `Client-Cert` header carries it. */
const header = (pem: string) =>
  `:${Buffer.from(new X509Certificate(pem).raw).toString("base64")}:`;

const executor = createRemoteExecutor({
  secret: SECRET,
  name: "resize-service",
  handlers: { "resize-image": () => ({ ok: true }) },
});
let seen = 0;
const app = new BunHttpAdapter(0, {
  request: { parseBody: false },
  logger: () => {},
});
app.use(
  forwardedClientCertificate({
    from: "rfc9440",
    proxies: [`${PLATFORM}/32`],
    verify: { ca: ca.cert },
  }),
);
app.all("/jobs", async (req, res) => {
  // The certificate says which machine is calling; the signature, checked
  // by the executor, that it may run jobs.
  if (clientCertificate(req)?.thumbprint !== gateway.thumbprint) {
    res.status(403).json({ code: "not-the-gateway" });
    return;
  }
  seen++;
  res.send(await executor(req.request));
});

/** A signed handshake from `peer`, with `headers`: the status and whether it was authenticated. */
async function call(peer: string, headers: Record<string, string> = {}) {
  const id = `hs_${crypto.randomUUID()}`;
  const response = await app.fetch("/jobs", {
    remoteAddress: peer,
    headers: {
      ...headers,
      "bun-jobs-id": id,
      "bun-jobs-signature": await signEnvelope(null, {
        direction: "request",
        secret: SECRET,
        id,
      }),
    },
  });
  const body = (await response.json()) as {
    authenticated?: boolean;
    code?: string;
  };
  return [response.status, body.authenticated ?? body.code ?? null];
}

try {
  /* ---------------------------------------------------------------- */
  step("forwardedClientCertificate(): the platform's header, and only its");

  const fromPlatform = await call(PLATFORM, {
    "client-cert": header(gateway.cert),
  });
  show("the gateway, through the platform", fromPlatform);
  checkEqual(
    "the gateway's certificate through the platform: the signed handshake",
    fromPlatform,
    [200, true],
  );
  checkEqual(
    "another service's certificate, from the same CA: 403",
    await call(PLATFORM, { "client-cert": header(other.cert) }),
    [403, "not-the-gateway"],
  );
  checkEqual("no certificate from the platform: 403", await call(PLATFORM), [
    403,
    "not-the-gateway",
  ]);
  checkEqual(
    "the gateway's header sent straight to the process: removed, 403",
    await call("192.0.2.50", { "client-cert": header(gateway.cert) }),
    [403, "not-the-gateway"],
  );
  checkEqual(
    "a certificate another CA issued: 400 from verify",
    await call(PLATFORM, { "client-cert": header(stranger.cert) }),
    [400, "client-certificate-malformed"],
  );
  checkEqual("the executor saw only the gateway's call", seen, 1);

  /* ---------------------------------------------------------------- */
  step("withRoots(): your CA beside the public roots, on the caller");

  const server = ca.server();
  const listener = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: mtls({ cert: server.cert, key: server.key, clientCa: ca.cert }),
    fetch: (request) => executor(request),
  });
  try {
    const roots = withRoots(ca.cert);
    checkEqual(
      "every public root, and your CA",
      [
        rootCertificates.every((root) => roots.includes(root)),
        roots.length - rootCertificates.length,
      ],
      [true, 1],
    );
    const id = `hs_${crypto.randomUUID()}`;
    const response = await fetch(`https://localhost:${listener.port}/`, {
      headers: {
        "bun-jobs-id": id,
        "bun-jobs-signature": await signEnvelope(null, {
          direction: "request",
          secret: SECRET,
          id,
        }),
      },
      tls: { ca: roots, cert: gateway.cert, key: gateway.key },
    });
    const body = (await response.json()) as { authenticated?: boolean };
    checkEqual(
      "the executor's private certificate verifies through them",
      [response.status, body.authenticated],
      [200, true],
    );
  } finally {
    await listener.stop(true);
  }
} finally {
  await app.close();
  ca.cleanup();
  foreign.cleanup();
}

summary();
