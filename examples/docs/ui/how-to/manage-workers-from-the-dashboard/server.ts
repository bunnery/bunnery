import type { BunRequest } from "@bunnery/common";
import type { Job } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/common";
import {
  BunJobs,
  createJobsApi,
  JOBS_API_ACTIONS,
  JOBS_API_OPT_IN_ACTIONS,
  MemoryDriver,
} from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const namespace = "my-app";
const driver = new MemoryDriver();
// Two services sharing one store, as two deployments would.
const api = new BunJobs({
  namespace,
  driver,
  service: "api",
  publishEvents: true,
});
const billing = new BunJobs({
  namespace,
  driver,
  service: "billing",
  publishEvents: true,
});

const sendEmail = async (job: Job<{ to: string }>) => {
  await Bun.sleep(200);
  return `sent to ${job.data.to}`;
};
void api.worker("emails", sendEmail, { name: "send", concurrency: 2 }).run();
void billing.worker("invoices", () => "rendered", { name: "render" }).run();

const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
// Every action on by default, plus changing workers' settings,
// which is off unless you ask for it.
const defaults = JOBS_API_ACTIONS.filter(
  (action) => !JOBS_API_OPT_IN_ACTIONS.has(action),
);
const jobsApi = createJobsApi({
  jobs: api,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
  actions: [...defaults, "workers.configure"],
});
const ui = jobsUi({ api: jobsApi, basePath: "/admin/jobs" });

const app = new BunHttpAdapter();
app.use(jobsApi.basePath, jobsApi.router);
jobsApi.websocket?.attach(app);
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs/workers");
