/**
 * The control plane's listener, `secureAdmin()`, on a public address: only
 * behind required client certificates or a trusted proxy.
 *
 * ```bash
 * bun 20-control/public-admin.ts
 * ```
 *
 * - `secureAdmin()` binds `127.0.0.1` unless told otherwise, and any
 *   loopback or internal address (`isPrivateBind()`) is fine. Any other
 *   (`0.0.0.0`, `::`, a public address, a host name) needs
 *   `allowPublicBind: true` and one of two guards; without both it throws
 *   a `ConfigError` before it listens.
 * - Guard one, client certificates: `tls.requestCert: true` with a `tls.ca`
 *   of your own. `requestCert` without a `ca`, or with `rejectUnauthorized:
 *   false`, is refused, and an unset `rejectUnauthorized` is set to `true`,
 *   so a client without a certificate of that CA fails the handshake.
 * - Guard two, a trusted proxy (`trustProxy`): the proxy in front does the
 *   checking, and the listener believes its forwarded address.
 * - The certificates come from `testCa()`, which needs `openssl`; the
 *   listeners bind port 0.
 */
import { generateKeyPairSync } from "node:crypto";
import process from "node:process";
import { testCa } from "@bunnery/common/mtls/testing";
import {
  createSecurityApi,
  isPrivateBind,
  secureAdmin,
} from "@bunnery/security/control";
import type { SecureAdminOptions } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("secureAdmin() on a public address");

if (Bun.which("openssl") === null) {
  console.log("skipped: openssl is not on PATH, and testCa() needs it");
  process.exit(0);
}

const store = memoryStore();
const api = createSecurityApi({
  store,
  // The host's sign-in: here the operator's id in a header.
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "bundle-key",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "audit-key",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { apiKeys: false, users: false },
  logger: () => {},
});

/* ------------------------------------------------------------------ */
step("which addresses count as private");
const addresses = [
  "127.0.0.1",
  "localhost",
  "::1",
  "10.0.4.2",
  "192.168.1.20",
  "0.0.0.0",
  "::",
  "203.0.113.5",
  "admin.example.com",
];
const verdicts = Object.fromEntries(
  addresses.map((address) => [address, isPrivateBind(address)]),
);
show("isPrivateBind", verdicts);
checkEqual("loopback and internal: private; everything else: not", verdicts, {
  "127.0.0.1": true,
  localhost: true,
  "::1": true,
  "10.0.4.2": true,
  "192.168.1.20": true,
  "0.0.0.0": false,
  "::": false,
  "203.0.113.5": false,
  "admin.example.com": false,
});

/* ------------------------------------------------------------------ */
step("what is refused, before anything listens");
const ca = testCa({ name: "Example operators' CA" });
const server = ca.server();
const operator = ca.client("alice");
const stranger = testCa({ name: "Somebody else's CA" }).client("mallory");

/** secureAdmin() on every interface with `extra`. */
const onEveryInterface = (extra: Partial<SecureAdminOptions>) =>
  secureAdmin({
    hostname: "0.0.0.0",
    port: 0,
    api,
    logger: () => {},
    ...extra,
  });

await checkRejects("0.0.0.0 with nothing", () => onEveryInterface({}), {
  name: "ConfigError",
  message: /allowPublicBind/,
});
await checkRejects(
  "allowPublicBind alone",
  () => onEveryInterface({ allowPublicBind: true }),
  { name: "ConfigError" },
);
await checkRejects(
  "requestCert without a ca of your own",
  () =>
    onEveryInterface({
      allowPublicBind: true,
      tls: { cert: server.cert, key: server.key, requestCert: true },
    }),
  { name: "ConfigError" },
);
await checkRejects(
  "requestCert with rejectUnauthorized: false",
  () =>
    onEveryInterface({
      allowPublicBind: true,
      tls: {
        cert: server.cert,
        key: server.key,
        ca: ca.cert,
        requestCert: true,
        rejectUnauthorized: false,
      },
    }),
  { name: "ConfigError" },
);

/* ------------------------------------------------------------------ */
step("required client certificates: the operator's CA only");
const guarded = await onEveryInterface({
  allowPublicBind: true,
  tls: { cert: server.cert, key: server.key, ca: ca.cert, requestCert: true },
});
const url = `https://127.0.0.1:${guarded.port}${api.basePath}/services`;
try {
  const answer = await fetch(url, {
    headers: { "x-op": "alice" },
    tls: { ca: ca.cert, cert: operator.cert, key: operator.key },
  });
  show("with the operator's certificate", answer.status);
  checkEqual("answered", answer.status, 200);

  /** Whether a call with `tls` fails before any answer. */
  const refusedAtHandshake = async (tls: Record<string, string>) => {
    try {
      const response = await fetch(url, { headers: { "x-op": "alice" }, tls });
      await response.body?.cancel();
      return false;
    } catch {
      return true;
    }
  };
  check(
    "without a certificate: refused at the handshake",
    await refusedAtHandshake({ ca: ca.cert }),
  );
  check(
    "with another CA's certificate: refused at the handshake",
    await refusedAtHandshake({
      ca: ca.cert,
      cert: stranger.cert,
      key: stranger.key,
    }),
  );
} finally {
  await guarded.close();
}

/* ------------------------------------------------------------------ */
step("a trusted proxy in front instead");
const proxied = await onEveryInterface({
  allowPublicBind: true,
  trustProxy: ["127.0.0.1/32"],
});
try {
  const answer = await fetch(
    `http://127.0.0.1:${proxied.port}${api.basePath}/services`,
    {
      headers: { "x-op": "alice", "x-forwarded-for": "198.51.100.7" },
    },
  );
  checkEqual(
    "listening, the proxy's forwarded call answered",
    answer.status,
    200,
  );
  await answer.body?.cancel();
} finally {
  await proxied.close();
}

ca.cleanup();
summary();
