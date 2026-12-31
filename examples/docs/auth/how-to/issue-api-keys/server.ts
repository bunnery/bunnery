import type { BunRequest, BunResponse } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
import { auth } from "./auth";

type Checked = ReturnType<typeof auth.api.verifyApiKey>;

// Each request's key is checked once, and the answer kept
// for the route.
const checked = new WeakMap<Request, Checked>();
function checkKey(req: BunRequest): Checked {
  let found = checked.get(req.request);
  if (found === undefined) {
    const key = req.get("x-api-key") ?? "";
    found = auth.api.verifyApiKey({ body: { key } });
    checked.set(req.request, found);
  }
  return found;
}

const security = createSecurity<BunRequest>({
  policy: {
    internal: false,
    limits: [{ id: "per-key", limit: 3, window: "1m", key: "apiKey" }],
  },
  // The key's id, never the key itself.
  identify: async (req) => ({
    apiKey: (await checkKey(req)).key?.id,
  }),
});

const app = new BunHttpAdapter();
await installSecurity(app, security);
mountAuth(app, auth);

app.get("/reports", async (req: BunRequest, res: BunResponse) => {
  const { key } = await checkKey(req);
  if (!key) {
    res.status(401).json({ error: "Send a valid x-api-key" });
    return;
  }
  res.json({ key: key.name });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
