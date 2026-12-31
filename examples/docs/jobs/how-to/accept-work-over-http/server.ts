import { BunHttpAdapter, validate } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { z } from "zod";

// What a request must send, checked before the handler.
const ReportBody = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, "month must look like 2026-12"),
});
type Report = z.infer<typeof ReportBody>;
const respond = { onFailure: "respond" } as const;

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});

// The slow part: it runs in a worker, not in the request.
jobs.define<Report, string>(
  "report",
  async (job) => {
    for (let part = 1; part <= 4; part++) {
      await Bun.sleep(100); // pretend to add up a quarter
      await job.updateProgress(part * 25);
    }
    return `https://files.example.com/${job.data.month}.csv`;
  },
  { attempts: 3 },
);
const queue = jobs.queue<Report, string>("jobs");
await jobs.start({ concurrency: 2 });

const app = new BunHttpAdapter();

const checked = validate({ body: ReportBody }, respond);
app.post("/reports", checked, async (req, res) => {
  // req.body is { month: string }, or the request got a 400.
  const job = await jobs.now("report", req.body);
  const status = `/reports/${job.id}`;
  res.status(202).location(status).json({ status });
});

app.get("/reports/:id", async (req, res) => {
  const job = await queue.getJob(req.params.id);
  if (!job || job.name !== "report") {
    res.status(404).json({ error: "no such report" });
    return;
  }
  res.json({
    state: job.state,
    progress: job.progress,
    file: job.returnValue ?? null,
  });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
