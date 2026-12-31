import { generateKeyPairSync } from "node:crypto";
import { createSecurityApi, secureAdmin } from "@bunnery/security/control";
import type { Operator } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi } from "@bunnery/ui/security";

// Who may use the dashboard, by a token in a cookie.
// Your app's own sign-in replaces this.
const operators: Record<string, Operator> = {
  "ada-token": { id: "ada", name: "Ada" },
};
const cookie = (header: string | null) =>
  new Bun.CookieMap(header ?? "").get("operator") ?? "";
const operatorOf = (header: string | null) => operators[cookie(header)] ?? null;

// A new signing key. Keep real ones in your secret store.
const newKey = () => generateKeyPairSync("ed25519").privateKey;

// The API: it holds the rules, bans and events.
const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/security-api",
  authenticate: (req) => operatorOf(req.get("cookie")),
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

// The dashboard: the page that shows what the API holds.
const ui = securityUi({ api, basePath: "/security" });

// Both, on this computer only.
const admin = await secureAdmin({ port: 3000, api, ui });

// Opening /sign-in/ada-token signs your browser in as Ada.
admin.adapter.get("/sign-in/:token", (req, res) => {
  const value = `operator=${req.params.token}`;
  res.setHeader("Set-Cookie", `${value}; Path=/; HttpOnly`);
  res.redirect("/security/");
});

console.log(`Open ${admin.url}/sign-in/ada-token`);
