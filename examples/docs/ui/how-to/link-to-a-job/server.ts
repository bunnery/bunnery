import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { jobLink, queueLink } from "./links";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
const invoices = jobs.queue("invoices");
// An id with a slash in it, as invoice numbers often have.
const id = "INV-2026/0042";
await invoices.add("render", { total: 120 }, { jobId: id });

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

await app.listen(3000);
// What an alert, a chat message or a ticket would carry.
console.log(`Job: ${jobLink("invoices", id)}`);
console.log(`Dead jobs: ${queueLink("invoices", "dead")}`);
