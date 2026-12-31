import { generateKeyPairSync } from "node:crypto";
import { testCa } from "@bunnery/common/mtls/testing";
import { createSecurityApi, secureAdmin } from "@bunnery/security/control";
import { sqliteStore } from "@bunnery/security/store";

const newKey = () => generateKeyPairSync("ed25519").privateKey;
const api = createSecurityApi({
  store: sqliteStore({ path: "security.sqlite" }),
  // Who is calling. Your app's own sign-in goes here.
  authenticate: (req) =>
    req.request.headers.get("authorization") === "Bearer ada-token"
      ? { id: "ada", name: "Ada" }
      : null,
  owners: ["ada"],
  // For this guide only: changes without a second factor.
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

// 1. Every interface, and nothing else: refused.
try {
  await secureAdmin({ hostname: "0.0.0.0", port: 3000, api });
} catch (error) {
  console.log(String(error));
}

// 2. Every interface, behind your own certificate
// authority. testCa() makes a throwaway one with openssl.
const ca = testCa({ name: "Example operators' CA" });
const server = ca.server();
const ada = ca.client("ada");
const admin = await secureAdmin({
  hostname: "0.0.0.0",
  port: 3000,
  api,
  allowPublicBind: true,
  tls: {
    cert: server.cert,
    key: server.key,
    // Only certificates this authority signed get in.
    ca: ca.cert,
    requestCert: true,
  },
});
console.log(`Listening on ${admin.url}`);

const url = "https://localhost:3000/security/api/services";
const headers = { Authorization: "Bearer ada-token" };
const withCert = { ca: ca.cert, cert: ada.cert, key: ada.key };
const answer = await fetch(url, { headers, tls: withCert });
console.log(`With Ada's certificate: ${answer.status}`);
try {
  await fetch(url, { headers, tls: { ca: ca.cert } });
} catch {
  console.log("Without one: refused before any answer");
}

await admin.close();
ca.cleanup();
