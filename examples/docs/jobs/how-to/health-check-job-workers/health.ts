import { BunHttpAdapter } from "@bunnery/common";
import { BunQueue } from "@bunnery/jobs";

const emails = new BunQueue("emails", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

const app = new BunHttpAdapter();
app.get("/healthz/emails", async (_req, res) => {
  const { demand, stalled, workers, paused } = await emails.getDemand();
  // Work a worker could take now, and nobody to take it.
  const noWorker = !paused && demand > 0 && workers === 0;
  const healthy = !noWorker && stalled === 0;
  res.status(healthy ? 200 : 503).json({ demand, stalled, workers });
});

await app.listen(3000, "127.0.0.1");
console.log("Listening on http://127.0.0.1:3000");
