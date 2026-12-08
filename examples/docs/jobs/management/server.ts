import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  publishEvents: true,
});
jobs.define("welcome", () => "sent");
await jobs.now("welcome", {}, { delay: 60_000 });

// Who may call the API. Here: anyone with the right header.
const authorize = (req: BunRequest) =>
  req.getHeader("authorization") === "Bearer let-me-in";

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize,
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
await app.listen(3000);
console.log("Listening on http://localhost:3000/admin/jobs");
