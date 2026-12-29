import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});

const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  // This app summons no workers and has no compute providers.
  sections: { summoning: false, providers: false },
  // A bar of tabs instead of the full header and side menu.
  shell: "tabs",
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
