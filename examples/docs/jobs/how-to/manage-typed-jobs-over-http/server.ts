import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { z } from "zod";

// The service's jobs, typed by name.
interface AppJobs {
  "send-email": {
    data: { to: string };
    result: { sent: true };
  };
  "build-report": { data: { month: string }; result: string };
}

const jobs = new BunJobs<AppJobs>({
  namespace: "my-app",
  publishEvents: true,
});
jobs.define("send-email", () => ({ sent: true }), {
  attempts: 3,
});
jobs.define("build-report", (job) => `for ${job.data.month}`);
// A name learned at run time, with a schema for its data.
const Audit = z.object({ action: z.string().min(1) });
jobs.defineByName("audit", (job) => job.data.action, {
  attempts: 5,
  schema: { data: Audit },
});

// The typed context goes to the API as it is: no cast.
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: (req: BunRequest) =>
    req.getHeader("authorization") === "Bearer let-me-in",
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
await app.listen(3000);
console.log("Listening on http://localhost:3000/admin/jobs");
