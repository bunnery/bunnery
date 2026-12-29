import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import type { Operator } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

// Who may use the API, by a bearer token, not a cookie.
// Your app's own sign-in issues the real ones.
const operators: Record<string, Operator> = {
  "demo-token-not-a-real-secret": { id: "ada", name: "Ada" },
};
const bearer = (header: string | null) =>
  header?.startsWith("Bearer ") ? header.slice(7) : "";

const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: (req) => operators[bearer(req.get("authorization"))] ?? null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

const app = new BunHttpAdapter();
// What reached the API: each call, its token and its trace id.
app.use(api.basePath, (req, _res, next) => {
  const token = req.get("authorization") ? "token" : "no token";
  const trace = req.get("x-trace-id") ?? "no trace id";
  console.log(`${req.method} ${req.path}: ${token}, ${trace}`);
  next();
});
app.use(api.basePath, api.router);

const sheet = "@bunnery/ui/security/mount.css";
const css = Bun.resolveSync(sheet, import.meta.dir);
app.get("/security.css", async (_req, res) => {
  await res.sendFile(css);
});
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });
const page = `${import.meta.dir}/index.html`;
app.get("/admin/security{/*rest}", async (_req, res) => {
  await res.sendFile(page);
});

await app.listen(3000);
console.log("Open http://localhost:3000/admin/security");
