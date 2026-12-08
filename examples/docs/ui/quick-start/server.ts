import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { BunJobs, createJobsApi } from "@kingsleyweb/bun-jobs";
import { jobsUi } from "@kingsleyweb/bun-ui/jobs";

// Some work to look at: an email job that takes a second.
const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
jobs.define<{ to: string }>("send-email", async (job) => {
  await Bun.sleep(1000);
  return `sent to ${job.data.to}`;
});
await jobs.start({ concurrency: 1 });
for (const to of ["ada@example.com", "grace@example.com", "alan@example.com"]) {
  await jobs.now("send-email", { to });
}

// Only you, on this computer, for now.
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);

// The API holds the data; the UI is the page that shows it.
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});
const ui = jobsUi({ api, basePath: "/admin/jobs" });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
api.websocket?.attach(app); // live updates
await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
