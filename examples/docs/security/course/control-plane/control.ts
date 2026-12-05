import { generateKeyPairSync } from "node:crypto";
import {
  bundlePublicKey,
  createSecurityApi,
  secureAdmin,
} from "@kingsleyweb/bun-security/control";
import type { Operator } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { securityUi } from "@kingsleyweb/bun-ui/security";

// Who may sign in, by a token in their cookie. Your
// app's own sign-in replaces this.
const operators: Record<string, Operator> = {
  "ada-token": { id: "ada", name: "Ada" },
};

// Reads one cookie from a request.
const cookie = (header: string | null, name: string) =>
  new Bun.CookieMap(header ?? "").get(name) ?? "";

// A new signing key. Keep real ones in your secret store.
const newKey = () => generateKeyPairSync("ed25519").privateKey;
const bundleKey = newKey();

const api = createSecurityApi({
  // For this course only: everything is kept in memory.
  store: memoryStore(),
  agents: { allowEphemeralStore: true },
  authenticate: (req) => {
    const token = cookie(req.get("cookie"), "operator");
    return operators[token] ?? null;
  },
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: bundleKey },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
  basePath: "/security-api",
});
const ui = securityUi({ api });

const admin = await secureAdmin({ port: 4000, api, ui });

// Opening /sign-in/ada-token signs you in as Ada.
admin.adapter.get("/sign-in/:token", (req, res) => {
  const value = `operator=${req.params.token}`;
  res.setHeader("Set-Cookie", `${value}; Path=/; HttpOnly`);
  res.redirect("/security/");
});

// The key my-app checks each signed policy with.
await Bun.write("bundle-key.pem", bundlePublicKey(bundleKey));

console.log(`Control plane on ${admin.url}`);
