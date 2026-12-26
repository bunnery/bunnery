import { coalesceRequests } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";

const app = new BunHttpAdapter();
let runs = 0;

// A slow report: 300 ms of work each time the handler runs.
app.get("/report", coalesceRequests(), async (_req, res) => {
  runs += 1;
  const run = runs;
  await Bun.sleep(300);
  res.json({ run, total: 1_234 });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
