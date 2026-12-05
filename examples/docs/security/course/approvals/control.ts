import { generateKeyPairSync } from "node:crypto";
import {
  bundlePublicKey,
  createSecurityApi,
  secureAdmin,
} from "@kingsleyweb/bun-security/control";
import type { Operator } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { securityUi } from "@kingsleyweb/bun-ui/security";

// Who may sign in, by a token in their cookie, and the
// code that stands in for their authenticator app. Your
// app's own sign-in replaces both.
type WithCode = Operator & { code: string };
const operators: Record<string, WithCode> = {
  "ada-token": { id: "ada", name: "Ada", code: "111111" },
  "bob-token": { id: "bob", name: "Bob", code: "222222" },
};

// Step-ups: who typed their code, and when.
const stepUps = new Map<string, { id: string; at: number }>();

// The page the dashboard opens to ask for the code.
const stepUpPage = `<!doctype html>
<title>Confirm it is you</title>
<form>
  <label>Your code
    <input name="code" autocomplete="one-time-code"
      inputmode="numeric" placeholder="111111"
      required pattern="[0-9]{6}">
  </label>
  <button>Confirm</button>
</form>
<script>
document.forms[0].onsubmit = async (event) => {
  event.preventDefault();
  const code = event.target.code.value;
  const answer = await fetch("/step-up", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
  if (!answer.ok) return alert("Wrong code");
  const done = { type: "bun-security:step-up", ok: true };
  opener?.postMessage(done, location.origin);
  close();
};
</script>`;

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
    const found = operators[token];
    return found ? { id: found.id, name: found.name } : null;
  },
  owners: ["ada", "bob"],
  // A dangerous change waits for a second person.
  approvals: "two-person",
  // A change needs a code typed in the last five minutes.
  stepUp: {
    verify: (req, operator) => {
      const token = cookie(req.get("cookie"), "stepped");
      const stepUp = stepUps.get(token);
      const fresh = Date.now() - (stepUp?.at ?? 0) < 300_000;
      return stepUp?.id === operator.id && fresh;
    },
    challenge: () => "/step-up",
  },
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

// The step-up page, and the code it sends.
admin.adapter.get("/step-up", (_req, res) => {
  res.type("html").send(stepUpPage);
});
admin.adapter.post("/step-up", async (req, res) => {
  const token = cookie(req.get("cookie"), "operator");
  const signedIn = operators[token];
  const { code } = (await req.webRequest().json()) as {
    code: string;
  };
  if (!signedIn || code !== signedIn.code) {
    return res.status(401).send("Wrong code\n");
  }
  const stepped = crypto.randomUUID();
  stepUps.set(stepped, { id: signedIn.id, at: Date.now() });
  const value = `stepped=${stepped}`;
  res.setHeader("Set-Cookie", `${value}; Path=/; HttpOnly`);
  res.send("Confirmed\n");
});

// The key my-app checks each signed policy with.
await Bun.write("bundle-key.pem", bundlePublicKey(bundleKey));

console.log(`Control plane on ${admin.url}`);
