/**
 * An agent whose key is bound to a client certificate: a control plane
 * behind mTLS, and `connectAgent({ tls })` presenting the agent's
 * certificate.
 *
 * ```bash
 * bun 18-fleet/agent-certificate.ts
 * ```
 *
 * - **`POST /agents` with `certificate`** binds the agent's key to one to
 *   four certificate thumbprints (`x5t#S256:<base64url>`). Every signed
 *   request of that agent must then arrive with one of those certificates,
 *   so a stolen secret alone is not enough.
 * - **`connectAgent({ tls })`** presents the agent's certificate and trusts
 *   the control plane's. `withRoots(ca)` from `@bunnery/common/mtls` adds
 *   the private CA to the public roots, where a bare `ca` would replace
 *   them.
 * - **The control plane is served by `serveMtls()`**, which tells the
 *   routes which certificate each request came with. A `Bun.serve` listener
 *   verifying certificates itself (as `secureAdmin({ tls })` does) can only
 *   say that one was verified, not which, so a bound key would be refused
 *   there; a proxy forwarding the certificate (`forwardedClientCertificate()`)
 *   works too. Its `mode: "request"` asks for a certificate without
 *   requiring one at the handshake, so the binding is what refuses an agent
 *   with no certificate, or with another one from the same CA.
 * - `serveMtls()` needs Bun 1.5.0 or later, and skips visibly on an older
 *   one. The certificates come from `testCa()`, which needs `openssl`. The store
 *   is a temporary SQLite file, since agents refuse a memory store; the
 *   listener binds port 0. Everything is closed at the end.
 */
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import { serveMtls, withRoots } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { createSecurity } from "@bunnery/security";
import { connectAgent } from "@bunnery/security/agent";
import type { SecurityAgent } from "@bunnery/security/agent";
import { createSecurityApi } from "@bunnery/security/control";
import { sqliteStore } from "@bunnery/security/store";
import { check, checkEqual, summary } from "../shared/check";
import { facts } from "../shared/facts";
import { show, step, title } from "../shared/console";

title("an agent bound to its client certificate");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH, and testCa() needs it");
  process.exit(0);
}
if (Bun.semver.order(Bun.version, "1.5.0") < 0) {
  console.log(`skipped: serveMtls() needs Bun 1.5.0 or later (${Bun.version})`);
  process.exit(0);
}

const FLEET_SECRET = "an-example-fleet-secret-of-32-bytes!!";
const BLOCKED = "203.0.113.200";
const work = mkdtempSync(join(tmpdir(), "bun-security-example-agent-cert-"));
const ca = testCa({ name: "Example fleet CA" });
const server = ca.server();
const agentCertificate = ca.client("checkout-1");
const otherCertificate = ca.client("checkout-elsewhere");
const operatorCertificate = ca.client("alice");

const keys = generateKeyPairSync("ed25519");
const store = sqliteStore({ path: join(work, "security.sqlite") });
await store.connect();
const api = createSecurityApi({
  store,
  // The host's sign-in: here the operator's id in a header.
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: { keyId: "sk_example", privateKey: keys.privateKey },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: FLEET_SECRET },
  agents: {},
  logger: () => {},
});
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
const front = await serveMtls(app, {
  port: 0,
  // Asked for, not required at the handshake: the key's binding decides.
  mode: "request",
  tls: { cert: server.cert, key: server.key, clientCa: ca.cert },
  logger: () => {},
});
const base = `https://127.0.0.1:${front.port}${api.basePath}`;
/** The operator's TLS: trusts the control plane, and presents alice's certificate. */
const operatorTls = {
  ca: ca.cert,
  cert: operatorCertificate.cert,
  key: operatorCertificate.key,
};

/** An operator's call: the status and the parsed body. */
async function call<T = Record<string, unknown>>(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    tls: operatorTls,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? undefined : JSON.parse(text)) as T,
  };
}

/** An agent for `checkout` with `secret`, presenting `tls`. */
function agentWith(
  name: string,
  secret: string,
  tls: { cert?: string; key?: string },
): { agent: SecurityAgent; engine: ReturnType<typeof createSecurity> } {
  const engine = createSecurity({
    secret: FLEET_SECRET,
    policy: { service: "checkout" },
    logger: () => {},
  });
  const agent = connectAgent({
    url: base,
    agent: "checkout-1",
    secret,
    service: "checkout",
    publicKeys: {
      sk_example: keys.publicKey
        .export({ format: "pem", type: "spki" })
        .toString(),
    },
    security: engine,
    stateFile: join(work, `${name}.json`),
    pollInterval: "1h",
    banPollInterval: "1h",
    reconcileInterval: "1h",
    heartbeatInterval: "1h",
    nudge: false,
    tls: { ca: withRoots(ca.cert), ...tls },
    logger: () => {},
  });
  return { agent, engine };
}

const running: SecurityAgent[] = [];
try {
  /* ------------------------------------------------------------------ */
  step("the operator registers the service, publishes, and binds the agent");
  checkEqual(
    "service created",
    (await call("POST", "/services", { id: "checkout", name: "Checkout" }))
      .status,
    201,
  );
  await call("PUT", "/policies/global/draft", {
    policy: { lists: [{ ip: BLOCKED, action: "block" }] },
    revision: null,
  });
  checkEqual(
    "published",
    (
      await call("POST", "/policies/global/publish", {
        expectedHead: null,
        confirm: "global",
      })
    ).status,
    200,
  );
  const made = await call<{ secret: string; certificate?: string[] }>(
    "POST",
    "/agents",
    {
      id: "checkout-1",
      service: "checkout",
      certificate: [`x5t#S256:${agentCertificate.thumbprint}`],
    },
  );
  checkEqual("agent registered, bound", made.status, 201);
  const listed = await call<{ certificate?: string[] }>(
    "GET",
    "/agents/checkout-1",
  );
  show("its certificate", listed.body.certificate);
  checkEqual("the binding, as the API shows it", listed.body.certificate, [
    `x5t#S256:${agentCertificate.thumbprint}`,
  ]);
  const secret = made.body.secret;

  /* ------------------------------------------------------------------ */
  step("with its own certificate: it syncs and enforces");
  const bound = agentWith("bound", secret, {
    cert: agentCertificate.cert,
    key: agentCertificate.key,
  });
  running.push(bound.agent);
  await bound.agent.ready;
  await bound.agent.sync();
  const status = bound.agent.status();
  show("status", { bundle: status.bundle, lastError: status.lastError });
  check("a bundle arrived", (status.bundle?.version ?? 0) > 0, status);
  checkEqual(
    `${BLOCKED} blocked`,
    (await bound.engine.evaluate(facts(BLOCKED))).action,
    "block",
  );

  /* ------------------------------------------------------------------ */
  step("the same secret without the certificate, or with another: refused");
  for (const [name, tls] of [
    ["none", {}],
    ["other", { cert: otherCertificate.cert, key: otherCertificate.key }],
  ] as const) {
    const stolen = agentWith(name, secret, tls);
    running.push(stolen.agent);
    await stolen.agent.ready;
    await stolen.agent.sync().catch(() => {});
    const refused = stolen.agent.status();
    show(`with ${name}`, {
      bundle: refused.bundle,
      lastError: refused.lastError,
    });
    checkEqual(`with ${name}: no bundle`, refused.bundle, null);
    check(
      `with ${name}: refused as unauthenticated`,
      (refused.lastError ?? "").endsWith("answered 401"),
      refused.lastError,
    );
    checkEqual(
      `with ${name}: nothing to enforce, ${BLOCKED} allowed`,
      (await stolen.engine.evaluate(facts(BLOCKED))).action,
      "allow",
    );
  }
} finally {
  await Promise.all(running.map((agent) => agent.close()));
  await front.close();
  await store.close();
  ca.cleanup();
  rmSync(work, { recursive: true, force: true });
}

summary();
