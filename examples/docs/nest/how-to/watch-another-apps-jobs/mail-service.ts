// The other app: a mail service whose jobs API serves live events.
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "mail-service", publishEvents: true });

// Every mail fails, so there is something to watch.
const worker = jobs.worker<{ to: string }>("mail", async (job) => {
  throw new Error(`The mail server refused ${job.data.to}`);
});
void worker.run();
setInterval(
  () =>
    void jobs
      .queue("mail")
      .add("send", { to: "ada@example.com" }, { attempts: 1 }),
  1000,
);

const authorize = (req: BunRequest) =>
  req.getHeader("authorization") === "Bearer demo-token-not-a-real-one";
const api = createJobsApi({ jobs, basePath: "/admin/jobs", authorize });

const app = new BunHttpAdapter();
api.websocket!.attach(app);
app.use(api.basePath, api.router);
await app.listen(4000);
console.log("Mail service on http://localhost:4000/admin/jobs");
