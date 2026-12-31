import type { PartnerClient } from "@bunnery/security/partners";
import { issueClientSecret, partnerRegistry } from "@bunnery/security/partners";
import { openStore } from "./store";

// `bun admin.ts add`, or `bun admin.ts off`.
const store = openStore();
await store.connect();
const registry = partnerRegistry({ store });
const by = "ada@example.com";

if (Bun.argv[2] === "add") {
  // The secret goes to the partner once. Only its
  // SHA-256 is stored.
  const login = issueClientSecret({ keyId: "login-1" });
  // A secret for signing calls: stored sealed.
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const client: Omit<PartnerClient, "revision"> = {
    id: "example-orders",
    partner: "example-partner",
    active: true,
    clientAuth: {
      method: "client_secret",
      secrets: [login.credential],
    },
    requestSigning: {
      alg: "hmac-sha256",
      secrets: [{ keyId: "signing-1", secret }],
    },
    tokenBinding: { mode: "none" },
    // Empty: from any address.
    ipAllowlist: [],
  };
  // `ifRevision: null`: only if no such client exists.
  const reason = "onboarding";
  const change = { ifRevision: null, by, reason };
  const written = await registry.put(client, change);
  console.log(`Added: ${written.ok ? "yes" : "no"}`);
  await Bun.write("partner-secret.txt", login.secret);
}

if (Bun.argv[2] === "off") {
  const current = await registry.clients("example-orders");
  if (!current) throw new Error("no such client");
  const read = Number(current.revision);
  const client = { ...current, active: false };
  const reason = "contract ended";
  // Ada writes over the revision she read.
  const ada = await registry.put(client, {
    ifRevision: read,
    by,
    reason,
  });
  console.log(`Ada switches it off: ${ada.ok ? "yes" : "no"}`);
  // Grace read the same revision before Ada wrote.
  const grace = await registry.put(current, {
    ifRevision: read,
    by: "grace@example.com",
    reason: "renewed",
  });
  const now = grace.revision;
  const said = grace.ok ? "yes" : `no, it is at ${now} now`;
  console.log(`Grace turns it back on: ${said}`);
}

registry.close();
await store.close();
