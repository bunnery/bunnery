import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, skipThrottle, throttle } from "@bunnery/common";

// Every route: 5 a minute for each client and route.
export const app = new BunHttpAdapter(0, {
  throttle: { limit: 5, window: "1m", scope: "route" },
});

// Same name (default), so this replaces the app's limit.
const tight = throttle({ limit: 2, window: "1m" });
app.post("/login", tight, (_req, res) => {
  res.json({ signedIn: true });
});

// Another name adds a limit: both count, either refuses.
const burst = throttle({
  limits: { burst: { limit: 3, window: "1s" } },
});
app.get("/search", burst, (_req, res) => {
  res.json({ results: [] });
});

// Signed-in users are counted by account, not address.
// (x-user stands in for your session's user id.)
function account(req: BunRequest) {
  return req.get("x-user") ?? req.clientAddress;
}
const perAccount = throttle({
  limit: 3,
  window: "1m",
  key: account,
});
app.get("/me", perAccount, (req, res) => {
  res.json({ user: req.get("x-user") });
});

// A load balancer's check is never refused.
app.get("/health", skipThrottle(), (_req, res) => {
  res.send("ok");
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
