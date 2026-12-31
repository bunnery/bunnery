import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

// A stand-in for a mail server that is down until you fix it.
let mailServerUp = false;

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
jobs.define<{ to: string }>("welcome", async (job) => {
  await Bun.sleep(100);
  if (!mailServerUp) throw new Error("mail server refused the connection");
  return `sent to ${job.data.to}`;
});
await jobs.start({ concurrency: 2 });
for (const to of ["ada@example.com", "grace@example.com"]) {
  await jobs.now("welcome", { to }, { attempts: 2, backoff: 200 });
}

// Only you, on this computer, for now.
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});
const ui = jobsUi({ api, basePath: "/admin/jobs" });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.use(ui.basePath, ui.router);
// The fix: bring the mail server back.
app.post("/mail-server/up", (_req, res) => {
  mailServerUp = true;
  res.json({ up: true });
});

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
