import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import type { Operator } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

// Who is signed in, by a token in a cookie, and the
// password that unlocks a locked screen. Your app's own
// sign-in replaces both.
const operators: Record<string, Operator> = {
  "ada-token": { id: "ada", name: "Ada", sessionId: "ada-1" },
};
const PASSWORD = "correct horse battery staple";
const cookie = (header: string | null) =>
  new Bun.CookieMap(header ?? "").get("operator") ?? "";
// The sessions the idle timeout has signed out.
const ended = new Set<string>();
const sessionOf = (operator: Operator) => operator.sessionId ?? operator.id;
const signedIn = (token: string) => {
  const operator = operators[token];
  if (operator === undefined) return null;
  return ended.has(sessionOf(operator)) ? null : operator;
};

const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: (req) => signedIn(cookie(req.get("cookie"))),
  owners: ["ada"],
  allowWithoutStepUp: true,
  // The idle timeout: after 2 minutes with no activity,
  // lock the screen, after a warning 30 seconds before.
  sessions: {
    end: (operator) => {
      ended.add(sessionOf(operator));
    },
    factors: () => ["password"],
    verify: (_req, _who, given) => given.password === PASSWORD,
    policy: {
      enabled: true,
      timeout: "2m",
      warnBefore: "30s",
      activity: ["pointer", "keyboard", "navigation"],
      onExpire: "lock",
      unlockWith: "password",
    },
  },
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

// The idle screens' stylesheet, from the package.
const sheet = "@bunnery/ui/idle/mount.css";
const css = Bun.resolveSync(sheet, import.meta.dir);

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.get("/idle.css", async (_req, res) => {
  await res.sendFile(css);
});
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });
// Your own page, built with anything: here, plain HTML.
app.get("/", async (_req, res) => {
  await res.sendFile(`${import.meta.dir}/index.html`);
});
// Opening /sign-in signs your browser in as Ada.
app.get("/sign-in", (_req, res) => {
  ended.delete("ada-1");
  res.setHeader("Set-Cookie", "operator=ada-token; Path=/; HttpOnly");
  res.redirect("/");
});

await app.listen(3000);
console.log("Open http://localhost:3000/sign-in");
