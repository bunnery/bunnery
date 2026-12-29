import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

// publishEvents: the API's live events show the jobs.
const jobs = new BunJobs({
  namespace: "my-app",
  publishEvents: true,
});
jobs.define("send-welcome", () => "sent");
const mail = jobs.queue("mail");
const options = { jobId: "welcome-ada" };
await mail.add("send-welcome", {}, options);

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: () => true,
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
await app.listen(3000);
const url = "http://localhost:3000/admin/jobs";
console.log(`Listening on ${url}`);
