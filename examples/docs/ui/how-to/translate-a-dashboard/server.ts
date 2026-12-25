import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { messages } from "./messages";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: () => true,
});

// English and French, and the right-to-left test language while you build.
const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  locales: ["en", "fr", "ar-XB"],
  messages,
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
