import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import type { Operator } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

// Who may use the dashboard, by a token in a cookie.
// Your app's own sign-in replaces this.
const operators: Record<string, Operator> = {
  "ada-token": { id: "ada", name: "Ada" },
};
const cookie = (header: string | null) =>
  new Bun.CookieMap(header ?? "").get("operator") ?? "";

// A new signing key. Keep real ones in your secret store.
const newKey = () => generateKeyPairSync("ed25519").privateKey;

// The API the dashboard reads. No securityUi(): your React
// app draws the dashboard itself.
const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: (req) => operators[cookie(req.get("cookie"))] ?? null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

// The dashboard's stylesheet, scoped to it, from the package.
const sheet = "@bunnery/ui/security/mount.css";
const css = Bun.resolveSync(sheet, import.meta.dir);

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.get("/security.css", async (_req, res) => {
  await res.sendFile(css);
});
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });
// Your React app's page, for every address it routes.
const page = `${import.meta.dir}/index.html`;
app.get("/admin", async (_req, res) => {
  await res.sendFile(page);
});
app.get("/admin/security{/*rest}", async (_req, res) => {
  await res.sendFile(page);
});
// Opening /sign-in signs your browser in as Ada.
app.get("/sign-in", (_req, res) => {
  res.setHeader("Set-Cookie", "operator=ada-token; Path=/; HttpOnly");
  res.redirect("/admin/security");
});

await app.listen(3000);
console.log("Open http://localhost:3000/sign-in");
