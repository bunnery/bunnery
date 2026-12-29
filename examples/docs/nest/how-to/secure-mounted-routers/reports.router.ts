import { BunRouter } from "@bunnery/common";

/** A router of the app's own, outside any controller: a read and a write. */
export function reportsRouter(): BunRouter {
  const router = new BunRouter();
  router.get("/daily", (_req, res) => res.json({ report: "daily" }));
  router.post("/export", (_req, res) => res.json({ exported: true }));
  return router;
}
