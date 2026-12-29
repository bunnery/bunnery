import type { BunRequest, ThrottleStore } from "@bunnery/common";
import { BunHttpAdapter, skipThrottle, throttle } from "@bunnery/common";

// express-rate-limit's keyGenerator: here, `key`.
const account = (req: BunRequest) => {
  return req.get("x-api-key") ?? req.clientAddress;
};

export function makeApp(store?: ThrottleStore) {
  // app.use(rateLimit({ windowMs: 60_000, limit: 5 }))
  const app = new BunHttpAdapter(0, {
    throttle: { limit: 5, window: "1m", store, prefix: "all" },
  });

  // rateLimit({ skipSuccessfulRequests: true, ... }):
  // only failed sign-ins count.
  const signIns = throttle({
    limit: 2,
    window: "15m",
    skipSuccessfulRequests: true,
    store,
    prefix: "sign-in",
  });
  app.post("/sign-in", signIns, (req, res) => {
    const good = req.get("x-password") === "right";
    res.sendStatus(good ? 204 : 401);
  });

  // A limit per API key, with the standard headers.
  const reports = throttle({
    limit: 3,
    window: "1h",
    key: account,
    headers: "ietf",
    store,
    prefix: "reports",
  });
  app.get("/reports", reports, (_req, res) => {
    res.json({ rows: 3 });
  });

  // No throttle of its own: the app-wide limit applies.
  app.get("/search", (_req, res) => {
    res.json({ hits: 0 });
  });

  // skip: () => true, for one route.
  app.get("/health", skipThrottle(), (_req, res) => {
    res.send("ok");
  });
  return app;
}
